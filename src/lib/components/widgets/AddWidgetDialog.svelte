<script lang="ts">
	import Icon from '#lib/components/ui/Icon.svelte';
	import { WIDGETS, type WidgetType } from '#lib/widgets/meta.ts';

	let {
		onAdd,
		types,
		full
	}: { onAdd: (type: WidgetType) => Promise<void>; types: WidgetType[]; full: boolean } = $props();
	let dialog: HTMLDialogElement | undefined = $state();
	let adding = $state<WidgetType | null>(null);

	export function open() {
		dialog?.showModal();
	}

	async function add(type: WidgetType) {
		adding = type;
		try {
			await onAdd(type);
			dialog?.close();
		} finally {
			adding = null;
		}
	}
</script>

<dialog bind:this={dialog} aria-labelledby="add-title">
	<div class="head">
		<h2 id="add-title">Widget hinzufügen</h2>
		<button type="button" class="icon-btn" onclick={() => dialog?.close()} aria-label="Schließen">
			<Icon name="x" />
		</button>
	</div>
	{#if full}
		<p class="note">Das Dashboard hat die maximale Anzahl an Widgets erreicht.</p>
	{/if}
	<ul>
		{#each types as type (type)}
			{@const meta = WIDGETS[type]}
			<li>
				<button
					type="button"
					class="option"
					onclick={() => add(type)}
					disabled={full || adding !== null}
				>
					<span class="icon"><Icon name={meta.icon} /></span>
					<span class="text">
						<strong>{meta.name}</strong>
						<span>{meta.description}</span>
						<small>{meta.sourceLabel}</small>
					</span>
					<Icon name={adding === type ? 'refresh-cw' : 'plus'} />
				</button>
			</li>
		{/each}
	</ul>
</dialog>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14px 16px 6px 20px;
	}
	h2 {
		font-size: var(--text-lg);
	}
	.note {
		padding: 0 20px;
		color: var(--err);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 4px 12px 16px;
		display: grid;
		gap: 8px;
		max-height: 70dvh;
		overflow: auto;
	}
	.option {
		display: flex;
		align-items: center;
		gap: 14px;
		width: 100%;
		text-align: left;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		cursor: pointer;
	}
	.option:hover:not(:disabled) {
		background: var(--surface-hover);
		border-color: var(--line-strong);
	}
	.option:disabled {
		opacity: 0.6;
		cursor: default;
	}
	.icon {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		flex: none;
		border-radius: var(--radius-sm);
		background: var(--surface-2);
		color: var(--primary);
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
	}
	.text span {
		font-size: var(--text-sm);
		color: var(--muted);
	}
	.text small {
		font-size: var(--text-xs);
		color: var(--muted);
	}
</style>
