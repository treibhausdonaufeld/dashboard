/** The dashboard every user gets on first login (PLAN.md §9.2 step 11). */
import {
	BREAKPOINTS,
	GRID_COLUMNS,
	WIDGETS,
	type Breakpoint,
	type LayoutRect,
	type WidgetType
} from '#lib/widgets/meta.ts';

export const DEFAULT_WIDGETS: WidgetType[] = [
	'nextcloud-calendar',
	'meldesystem-issues',
	'bot-decisions',
	'nextcloud-mail',
	'nextcloud-polls',
	'bot-protocols',
	'nextcloud-birthdays'
];

/** Packs widgets left-to-right, top-to-bottom for every breakpoint. */
export function packLayouts(types: WidgetType[]): Record<Breakpoint, LayoutRect>[] {
	const result: Record<Breakpoint, LayoutRect>[] = types.map(
		() => ({}) as Record<Breakpoint, LayoutRect>
	);
	for (const breakpoint of BREAKPOINTS) {
		const columns = GRID_COLUMNS[breakpoint];
		let x = 0;
		let y = 0;
		let rowHeight = 0;
		types.forEach((type, index) => {
			const c = WIDGETS[type].sizes[breakpoint];
			const w = Math.min(c.w, columns);
			if (x + w > columns) {
				x = 0;
				y += rowHeight;
				rowHeight = 0;
			}
			result[index]![breakpoint] = { x, y, w, h: c.h };
			x += w;
			rowHeight = Math.max(rowHeight, c.h);
		});
	}
	return result;
}
