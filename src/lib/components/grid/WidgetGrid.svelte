<script lang="ts">
	import 'gridstack/dist/gridstack.min.css';
	import type { GridItemHTMLElement, GridStack, GridStackNode } from 'gridstack';
	import { onMount, type Snippet } from 'svelte';
	import {
		GRID_COLUMNS,
		WIDGETS,
		isWidgetType,
		type Breakpoint,
		type LayoutRect,
		type WidgetInstance
	} from '#lib/widgets/meta.ts';

	export interface RectChange {
		widgetId: string;
		rect: LayoutRect;
	}

	interface Props {
		widgets: WidgetInstance[];
		breakpoint: Breakpoint;
		editing: boolean;
		onLayoutChange: (changes: RectChange[]) => void;
		item: Snippet<[WidgetInstance, number]>;
	}
	let { widgets, breakpoint, editing, onLayoutChange, item }: Props = $props();

	let container: HTMLDivElement | undefined = $state();
	let grid: GridStack | null = null;
	let lib: {
		DDTouch: typeof import('gridstack/dist/dd-touch').DDTouch;
		Utils: typeof import('gridstack').Utils;
	} | null = null;
	let applying = false;

	function constraints(widget: WidgetInstance, bp: Breakpoint) {
		if (!isWidgetType(widget.type)) return { minW: 1, minH: 2, maxW: GRID_COLUMNS[bp], maxH: 12 };
		const s = WIDGETS[widget.type].sizes[bp];
		return { minW: s.minW, minH: s.minH, maxW: Math.min(s.maxW, GRID_COLUMNS[bp]), maxH: s.maxH };
	}

	function rectOf(widget: WidgetInstance, bp: Breakpoint): LayoutRect {
		return widget.layouts[bp] ?? { x: 0, y: 0, w: GRID_COLUMNS[bp], h: 4 };
	}

	/** Svelte action: registers DOM items created after GridStack.init(). */
	function gridItem(node: HTMLElement) {
		if (grid) {
			applying = true;
			grid.makeWidget(node);
			applying = false;
		}
		return {
			destroy() {
				// Keep the DOM: Svelte owns it and removes it itself.
				if (grid && (node as GridItemHTMLElement).gridstackNode)
					grid.removeWidget(node, false, false);
			}
		};
	}

	onMount(() => {
		let disposed = false;
		void Promise.all([import('gridstack'), import('gridstack/dist/dd-touch')]).then(
			([{ GridStack, Utils }, { DDTouch }]) => {
				if (disposed || !container) return;
				lib = { DDTouch, Utils };
				const instance = GridStack.init(
					{
						column: GRID_COLUMNS[breakpoint],
						cellHeight: 64,
						margin: 8,
						mode: 'top',
						animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
						staticGrid: !editing,
						handle: '.handle',
						alwaysShowResizeHandle: 'mobile',
						resizable: { handles: 'se' }
					},
					container
				);
				if (!instance) return;
				grid = instance;
				instance.on('change', (_event: Event, nodes: GridStackNode[]) => {
					if (applying) return;
					const changes = nodes
						.filter(
							(n) =>
								n.id &&
								n.x !== undefined &&
								n.y !== undefined &&
								n.w !== undefined &&
								n.h !== undefined
						)
						.map((n) => ({ widgetId: String(n.id), rect: { x: n.x!, y: n.y!, w: n.w!, h: n.h! } }));
					if (changes.length) onLayoutChange(changes);
				});
			}
		);
		return () => {
			disposed = true;
			grid?.destroy(false);
			grid = null;
		};
	});

	// Breakpoint switch: change column count and apply the stored layout for it.
	let appliedBreakpoint: Breakpoint | undefined;
	$effect(() => {
		const bp = breakpoint;
		if (!grid) {
			appliedBreakpoint = bp;
			return;
		}
		if (bp === appliedBreakpoint) return;
		appliedBreakpoint = bp;
		applyLayout();
	});

	/** Shows the stored layout of the current breakpoint. */
	export function applyLayout() {
		if (!grid) return;
		const bp = breakpoint;
		applying = true;
		grid.batchUpdate();
		grid.column(GRID_COLUMNS[bp], 'none');
		const items = grid.getGridItems().flatMap((el) => {
			const widget = widgets.find((w) => w.id === el.gridstackNode?.id);
			return widget ? [{ el, widget, rect: rectOf(widget, bp) }] : [];
		});
		// Top to bottom, so that placing a widget only pushes ones that follow.
		items.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
		for (const { el, widget, rect } of items)
			grid.update(el, { ...rect, ...constraints(widget, bp) });
		grid.batchUpdate(false);
		applying = false;
	}

	$effect(() => {
		// Read the prop before `grid?.`: while the library is still loading, the
		// short circuit would skip it and the effect would never run again.
		const locked = !editing;
		grid?.setStatic(locked);
	});

	/**
	 * GridStack waits for a long press before a touch drag, so that swipes on a
	 * widget scroll the page. Grips have no other purpose (and `touch-action:
	 * none`), so start right away; GridStack skips touches marked as handled.
	 */
	function startTouchDrag(event: TouchEvent) {
		const touch = event.touches[0];
		if (!editing || !lib || !touch || event.touches.length > 1 || lib.DDTouch.touchHandled) return;
		if (!(event.target as Element).closest('.handle, .ui-resizable-handle')) return;
		lib.DDTouch.touchHandled = true;
		lib.Utils.simulateMouseEvent(touch, 'mousedown');
	}

	/** Moves/resizes a widget from the keyboard (arrow keys, Shift = resize). */
	export function nudge(widgetId: string, dx: number, dy: number, resize: boolean) {
		const el = grid?.getGridItems().find((e) => e.gridstackNode?.id === widgetId);
		const node = el?.gridstackNode;
		if (!grid || !el || !node) return;
		const cols = GRID_COLUMNS[breakpoint];
		const next = resize
			? {
					w: Math.max(1, Math.min(cols - (node.x ?? 0), (node.w ?? 1) + dx)),
					h: Math.max(1, (node.h ?? 1) + dy)
				}
			: {
					x: Math.max(0, Math.min(cols - (node.w ?? 1), (node.x ?? 0) + dx)),
					y: Math.max(0, (node.y ?? 0) + dy)
				};
		grid.update(el, next);
	}
</script>

<div class="grid-stack" bind:this={container} ontouchstartcapture={startTouchDrag}>
	{#each widgets as widget, index (widget.id)}
		{@const rect = rectOf(widget, breakpoint)}
		{@const c = constraints(widget, breakpoint)}
		<div
			class="grid-stack-item"
			{...{
				'gs-id': widget.id,
				'gs-x': rect.x,
				'gs-y': rect.y,
				'gs-w': rect.w,
				'gs-h': rect.h,
				'gs-min-w': c.minW,
				'gs-max-w': c.maxW,
				'gs-min-h': c.minH,
				'gs-max-h': c.maxH
			}}
			use:gridItem
		>
			<div class="grid-stack-item-content">
				{@render item(widget, index)}
			</div>
		</div>
	{/each}
</div>

<style>
	.grid-stack {
		margin: -8px;
	}
	.grid-stack :global(.grid-stack-item-content) {
		overflow: visible !important;
	}
	.grid-stack :global(.grid-stack-placeholder > .placeholder-content) {
		background: var(--surface-2);
		border: 2px dashed var(--primary);
		border-radius: var(--radius);
	}
	.grid-stack :global(.ui-resizable-se) {
		width: 22px;
		height: 22px;
		right: 4px;
		bottom: 4px;
		touch-action: none;
	}
</style>
