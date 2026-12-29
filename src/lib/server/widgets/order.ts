/**
 * Reading order of a layout, and packing widgets in a given order. The big
 * screen leads: smaller screens show its widgets in the same order.
 */
import { GRID_COLUMNS, type Breakpoint, type LayoutRect } from '#lib/widgets/meta.ts';

const overlaps = (a: LayoutRect, b: LayoutRect) =>
	a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Moves every rectangle up as far as possible, like the grid does on screen. */
function compact<T extends { rect: LayoutRect }>(items: T[]): T[] {
	const placed: T[] = [];
	for (const item of [...items].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x)) {
		const rect = { ...item.rect };
		while (placed.some((p) => overlaps(p.rect, rect))) rect.y++;
		while (rect.y > 0 && !placed.some((p) => overlaps(p.rect, { ...rect, y: rect.y - 1 })))
			rect.y--;
		placed.push({ ...item, rect });
	}
	return placed;
}

/**
 * Ids from left to right, then down. Columns rarely line up exactly, so
 * widgets that start within the upper half of a row's first widget count as
 * the same row.
 */
export function readingOrder(items: { id: string; rect: LayoutRect }[]): string[] {
	let rest = compact(items).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
	const order: string[] = [];
	while (rest.length) {
		const top = rest[0]!.rect.y;
		const height = Math.min(...rest.filter((i) => i.rect.y === top).map((i) => i.rect.h));
		const inRow = (i: { rect: LayoutRect }) => i.rect.y < top + height / 2;
		const row = rest.filter(inRow).sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y);
		order.push(...row.map((i) => i.id));
		rest = rest.filter((i) => !inRow(i));
	}
	return order;
}

/** Places sizes left-to-right, top-to-bottom. */
export function packRects(sizes: { w: number; h: number }[], columns: number): LayoutRect[] {
	let x = 0;
	let y = 0;
	let rowHeight = 0;
	return sizes.map((size) => {
		const w = Math.min(size.w, columns);
		if (x + w > columns) {
			x = 0;
			y += rowHeight;
			rowHeight = 0;
		}
		const rect = { x, y, w, h: size.h };
		x += w;
		rowHeight = Math.max(rowHeight, size.h);
		return rect;
	});
}

interface Arranged {
	id: string;
	layouts: Record<Breakpoint, LayoutRect>;
}

/** The layouts a small screen has when it follows the big one. */
function followDesktop(widgets: Arranged[], breakpoint: Breakpoint): Map<string, LayoutRect> {
	const byId = new Map(widgets.map((w) => [w.id, w]));
	const order = readingOrder(widgets.map((w) => ({ id: w.id, rect: w.layouts.desktop })));
	const rects = packRects(
		order.map((id) => byId.get(id)!.layouts[breakpoint]),
		GRID_COLUMNS[breakpoint]
	);
	return new Map(order.map((id, index) => [id, rects[index]!]));
}

/**
 * Leaves out widgets. Those below move up on the big screen, which can change
 * its order, so small screens that follow it are arranged again. Small screens
 * someone arranged by hand stay as they are.
 */
export function omitWidgets<T extends Arranged>(all: T[], keep: (widget: T) => boolean): T[] {
	let visible = all.filter(keep);
	if (visible.length === all.length) return all;
	for (const breakpoint of ['mobile', 'tablet'] as const) {
		const followed = followDesktop(all, breakpoint);
		const follows = all.every((w) => {
			const rect = followed.get(w.id)!;
			return rect.x === w.layouts[breakpoint].x && rect.y === w.layouts[breakpoint].y;
		});
		if (!follows) continue;
		const rects = followDesktop(visible, breakpoint);
		visible = visible.map((w) => ({
			...w,
			layouts: { ...w.layouts, [breakpoint]: rects.get(w.id)! }
		}));
	}
	return visible;
}
