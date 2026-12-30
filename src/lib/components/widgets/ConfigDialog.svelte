<script lang="ts">
	import { api, ApiError } from '#lib/client/api.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import { matchCollection } from '#lib/widgets/collections.ts';
	import {
		WIDGETS,
		isWidgetType,
		type FieldDescriptor,
		type WidgetInstance
	} from '#lib/widgets/meta.ts';

	interface OptionItem {
		id: string;
		name: string;
		color?: string | null;
		group?: string;
	}

	let {
		onSave,
		shared
	}: {
		/** Editing the shared dashboard: choices that only exist for one user are not offered. */
		shared: boolean;
		onSave: (
			widget: WidgetInstance,
			patch: { title: string; settings: Record<string, unknown> }
		) => Promise<void>;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let widget = $state<WidgetInstance | null>(null);
	let title = $state('');
	let values: Record<string, unknown> = $state({});
	let options: Record<string, { loading: boolean; items: OptionItem[]; error: string | null }> =
		$state({});
	let saving = $state(false);
	let error = $state<string | null>(null);

	const meta = $derived(widget && isWidgetType(widget.type) ? WIDGETS[widget.type] : null);

	const fields = $derived(
		(meta?.fields ?? []).filter((f) => !(shared && f.kind === 'source' && f.perUser))
	);

	export function open(target: WidgetInstance) {
		widget = target;
		title = target.title;
		values = structuredClone($state.snapshot(target.settings) as Record<string, unknown>);
		options = {};
		error = null;
		dialog?.showModal();
		for (const field of fields) {
			if (field.kind === 'source' || field.kind === 'sourceSingle')
				void loadOptions(field.optionsKind);
		}
	}

	async function loadOptions(kind: string) {
		if (!widget) return;
		options[kind] = { loading: true, items: [], error: null };
		try {
			const result = await api<{ items: OptionItem[] }>(
				`/api/v1/widgets/${widget.id}/options?kind=${kind}`
			);
			options[kind] = { loading: false, items: result.items, error: null };
			// Choices made by another admin refer to their view of the same collection.
			for (const field of fields)
				if (field.kind === 'source' && field.optionsKind === kind && values[field.key] !== 'all')
					values[field.key] = [
						...new Set(selected(field).map((id) => matchCollection(result.items, id)?.id ?? id))
					];
		} catch (e) {
			options[kind] = {
				loading: false,
				items: [],
				error: e instanceof ApiError ? e.message : 'Konnte nicht geladen werden.'
			};
		}
	}

	function selected(field: FieldDescriptor): string[] {
		const v = values[field.key];
		return Array.isArray(v) ? (v as string[]) : [];
	}

	function toggleItem(field: FieldDescriptor, id: string, on: boolean) {
		const rest = selected(field).filter((value) => value !== id);
		const next = on ? [...rest, id] : rest;
		values[field.key] = next.length ? next : 'all';
	}

	function choose(field: FieldDescriptor & { kind: 'sourceSingle' }, id: string) {
		const items = options[field.optionsKind]?.items ?? [];
		const name = (value: unknown) => items.find((i) => i.id === value)?.name;
		const chosen = name(id);
		const automatic = [meta?.defaultTitle, name(values[field.key])].includes(title.trim());
		if (field.namesWidget && chosen && automatic) title = chosen.slice(0, 80);
		values[field.key] = id;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!widget) return;
		saving = true;
		error = null;
		try {
			await onSave(widget, {
				title: title.trim(),
				settings: $state.snapshot(values) as Record<string, unknown>
			});
			dialog?.close();
		} catch (e) {
			error =
				e instanceof ApiError
					? [e.message, ...((e.body.issues as string[] | undefined) ?? []).slice(0, 3)].join(' ')
					: 'Speichern fehlgeschlagen.';
		} finally {
			saving = false;
		}
	}
</script>

<dialog bind:this={dialog} aria-labelledby="config-title">
	{#if widget && meta}
		<form onsubmit={submit}>
			<div class="head">
				<h2 id="config-title"><Icon name={meta.icon} /> {meta.name} einstellen</h2>
				<button
					type="button"
					class="icon-btn"
					onclick={() => dialog?.close()}
					aria-label="Schließen"
				>
					<Icon name="x" />
				</button>
			</div>
			<div class="fields">
				<label class="field">
					<span>Titel</span>
					<input type="text" bind:value={title} required maxlength="80" />
				</label>
				{#each fields as field (field.key)}
					{#if field.kind === 'number'}
						<label class="field">
							<span>{field.label}{field.unit ? ` (${field.unit})` : ''}</span>
							<input
								type="number"
								min={field.min}
								max={field.max}
								step={field.step ?? 1}
								value={values[field.key] as number}
								oninput={(e) => (values[field.key] = e.currentTarget.valueAsNumber)}
								required
							/>
						</label>
					{:else if field.kind === 'boolean'}
						<label class="check">
							<input
								type="checkbox"
								checked={!!values[field.key]}
								onchange={(e) => (values[field.key] = e.currentTarget.checked)}
							/>
							<span>{field.label}</span>
						</label>
					{:else if field.kind === 'select'}
						<label class="field">
							<span>{field.label}</span>
							<select
								value={values[field.key] as string}
								onchange={(e) => (values[field.key] = e.currentTarget.value)}
							>
								{#each field.choices as choice (choice.value)}<option value={choice.value}>
										{choice.label}
									</option>{/each}
							</select>
						</label>
					{:else if field.kind === 'sourceSingle'}
						{@const opt = options[field.optionsKind]}
						<label class="field">
							<span>{field.label}</span>
							<select
								value={values[field.key] as string}
								onchange={(e) => choose(field, e.currentTarget.value)}
								disabled={opt?.loading}
							>
								{#if field.allLabel}<option value="">{field.allLabel}</option>{/if}
								{#if values[field.key] && !opt?.items.some((i) => i.id === values[field.key])}
									<option value={values[field.key] as string}>{values[field.key]}</option>
								{/if}
								{#each opt?.items ?? [] as item (item.id)}<option value={item.id}>
										{item.name}
									</option>{/each}
							</select>
							{#if opt?.error}<small class="error">{opt.error}</small>{/if}
						</label>
					{:else if field.kind === 'source'}
						{@const opt = options[field.optionsKind]}
						<fieldset class="field">
							<legend>{field.label}</legend>
							<label class="check">
								<input
									type="checkbox"
									checked={values[field.key] === 'all'}
									onchange={(e) =>
										(values[field.key] = e.currentTarget.checked
											? 'all'
											: opt?.items[0]
												? [opt.items[0].id]
												: 'all')}
								/>
								<span>{field.allLabel}</span>
							</label>
							{#if opt?.loading}
								<p class="muted">Lädt…</p>
							{:else if opt?.error}
								<p class="error">
									{opt.error}
									<button
										type="button"
										class="btn btn-ghost"
										onclick={() => loadOptions(field.optionsKind)}
									>
										Erneut
									</button>
								</p>
							{:else if values[field.key] !== 'all'}
								<div class="choices">
									{#each opt?.items ?? [] as item (item.id)}
										<label class="check">
											<input
												type="checkbox"
												checked={selected(field).includes(item.id)}
												onchange={(e) => toggleItem(field, item.id, e.currentTarget.checked)}
											/>
											{#if item.color}<span class="dot" style:background={item.color}></span>{/if}
											<span>
												{item.name}{#if item.group}<small class="muted"> · {item.group}</small>{/if}
											</span>
										</label>
									{/each}
									{#each selected(field).filter((id) => !opt?.items.some((i) => i.id === id)) as missing (missing)}
										<label class="check missing">
											<input
												type="checkbox"
												checked
												onchange={(e) => toggleItem(field, missing, e.currentTarget.checked)}
											/>
											<span>Nicht mehr verfügbar ({missing.slice(-24)})</span>
										</label>
									{/each}
								</div>
							{/if}
						</fieldset>
					{/if}
				{/each}
			</div>
			{#if error}<p class="error" role="alert">{error}</p>{/if}
			<div class="foot">
				<button type="button" class="btn btn-ghost" onclick={() => dialog?.close()}>
					Abbrechen
				</button>
				<button type="submit" class="btn btn-primary" disabled={saving}>
					{saving ? 'Speichert…' : 'Speichern'}
				</button>
			</div>
		</form>
	{/if}
</dialog>

<style>
	form {
		display: flex;
		flex-direction: column;
		max-height: 85dvh;
	}
	.head,
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 16px 10px 20px;
		gap: 8px;
	}
	.foot {
		justify-content: flex-end;
		border-top: 1px solid var(--line);
	}
	h2 {
		font-size: var(--text-lg);
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.fields {
		overflow: auto;
		padding: 4px 20px 16px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		border: 0;
		padding: 0;
		margin: 0;
	}
	.field > span,
	legend {
		font-weight: 600;
		font-size: var(--text-sm);
		padding: 0;
		margin-bottom: 4px;
	}
	input[type='text'],
	input[type='number'],
	select {
		min-height: 44px;
		padding: 8px 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 40px;
		cursor: pointer;
	}
	.check input {
		width: 20px;
		height: 20px;
		accent-color: var(--primary);
	}
	.choices {
		padding-left: 12px;
		border-left: 2px solid var(--line);
		max-height: 240px;
		overflow: auto;
	}
	.missing {
		color: var(--err);
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		flex: none;
	}
	.error {
		color: var(--err);
		padding: 0 20px;
		margin: 0;
	}
</style>
