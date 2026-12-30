/** The dashboard every user gets on first login (PLAN.md §9.2 step 11). */
import {
	BREAKPOINTS,
	GRID_COLUMNS,
	WIDGETS,
	type Breakpoint,
	type LayoutRect,
	type WidgetType
} from '#lib/widgets/meta.ts';
import { packRects } from './order';

export const DEFAULT_WIDGETS: WidgetType[] = [
	'nextcloud-calendar',
	'meldesystem-issues',
	'bot-decisions',
	'nextcloud-mail',
	'nextcloud-polls',
	'bot-protocols',
	'nextcloud-birthdays',
	'matrix-messages'
];

/** Packs widgets left-to-right, top-to-bottom for every breakpoint. */
export function packLayouts(types: WidgetType[]): Record<Breakpoint, LayoutRect>[] {
	const result: Record<Breakpoint, LayoutRect>[] = types.map(
		() => ({}) as Record<Breakpoint, LayoutRect>
	);
	for (const breakpoint of BREAKPOINTS) {
		const sizes = types.map((type) => WIDGETS[type].sizes[breakpoint]);
		packRects(sizes, GRID_COLUMNS[breakpoint]).forEach((rect, index) => {
			result[index]![breakpoint] = rect;
		});
	}
	return result;
}
