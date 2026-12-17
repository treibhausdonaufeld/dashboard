<script lang="ts">
	import { api } from '#lib/client/api.ts';
	import { announce } from '#lib/client/ui.svelte.ts';
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Tool {
		slug: string;
		name: string;
		url: string;
		category: string;
		icon: string;
		description: string | null;
		hidden: boolean;
		sortOrder: number;
	}

	let { tools = $bindable() }: { tools: Tool[] } = $props();
	let dialog: HTMLDialogElement | undefined = $state();
	let error = $state('');

	export function open() {
		error = '';
		dialog?.showModal();
	}

	async function toggle(tool: Tool) {
		try {
			tools = await api<Tool[]>('/api/v1/me/tools', {
				method: 'PATCH',
				body: { changes: [{ slug: tool.slug, hidden: !tool.hidden }] }
			});
			announce(`${tool.name} ${tool.hidden ? 'wird angezeigt' : 'ausgeblendet'}`);
		} catch {
			error = 'Konnte nicht gespeichert werden.';
		}
	}

	async function move(index: number, delta: number) {
		const target = index + delta;
		if (target < 0 || target >= tools.length) return;
		const reordered = [...tools];
		[reordered[index], reordered[target]] = [reordered[target]!, reordered[index]!];
		try {
			tools = await api<Tool[]>('/api/v1/me/tools', {
				method: 'PATCH',
				body: { changes: reordered.map((t, i) => ({ slug: t.slug, sortOrder: (i + 1) * 10 })) }
			});
		} catch {
			error = 'Konnte nicht gespeichert werden.';
		}
	}
</script>

<dialog bind:this={dialog} aria-labelledby="tools-title">
	<div class="head">
		<h2 id="tools-title">Werkzeuge anpassen</h2>
		<button type="button" class="icon-btn" onclick={() => dialog?.close()} aria-label="Schließen">
			<Icon name="x" />
		</button>
	</div>
	<p class="muted intro">
		Wähle aus, welche Werkzeuge in der Seitenleiste erscheinen. Das Ausblenden ändert keine
		Berechtigungen.
	</p>
	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<ul>
		{#each tools as tool, index (tool.slug)}
			<li>
				<label>
					<input type="checkbox" checked={!tool.hidden} onchange={() => toggle(tool)} />
					<Icon name={tool.icon} />
					<span>{tool.name}</span>
				</label>
				<span class="order">
					<button
						type="button"
						class="icon-btn"
						onclick={() => move(index, -1)}
						disabled={index === 0}
						aria-label="{tool.name} nach oben"
					>
						<Icon name="arrow-up" size={18} />
					</button>
					<button
						type="button"
						class="icon-btn"
						onclick={() => move(index, 1)}
						disabled={index === tools.length - 1}
						aria-label="{tool.name} nach unten"
					>
						<Icon name="arrow-down" size={18} />
					</button>
				</span>
			</li>
		{/each}
	</ul>
</dialog>

<style>
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 16px 16px 0 20px;
	}
	h2 {
		font-size: var(--text-lg);
	}
	.intro,
	.error {
		padding: 0 20px;
		font-size: var(--text-sm);
	}
	.error {
		color: var(--err);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0 12px 16px;
		max-height: 60vh;
		overflow: auto;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		border-bottom: 1px solid var(--line);
	}
	label {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		padding: 0 8px;
		flex: 1;
		cursor: pointer;
	}
	input {
		width: 20px;
		height: 20px;
		accent-color: var(--primary);
	}
	.order {
		display: flex;
	}
	.icon-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
</style>
