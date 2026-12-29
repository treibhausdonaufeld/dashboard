import { describe, expect, it } from 'vitest';
import { packRects, readingOrder } from '#lib/server/widgets/order.ts';

const item = (id: string, x: number, y: number, w: number, h: number) => ({
	id,
	rect: { x, y, w, h }
});

describe('readingOrder', () => {
	it('reads rows left to right even when columns do not line up', () => {
		// The middle column is shorter, so its second widget starts one row higher.
		const items = [
			item('polls', 4, 5, 4, 5),
			item('protocols', 8, 6, 4, 6),
			item('mail', 0, 6, 4, 6),
			item('decisions', 8, 0, 4, 6),
			item('calendar', 0, 0, 4, 6),
			item('issues', 4, 0, 4, 5),
			item('birthdays', 0, 12, 4, 5)
		];
		expect(readingOrder(items)).toEqual([
			'calendar',
			'issues',
			'decisions',
			'mail',
			'polls',
			'protocols',
			'birthdays'
		]);
	});

	it('ignores gaps, which the grid closes on screen', () => {
		expect(readingOrder([item('b', 6, 0, 6, 4), item('a', 0, 9, 6, 4)])).toEqual(['a', 'b']);
	});
});

describe('packRects', () => {
	it('wraps to the next row and limits widths to the columns', () => {
		const size = (w: number, h: number) => ({ w, h });
		expect(packRects([size(3, 5), size(3, 6), size(12, 4)], 6)).toEqual([
			{ x: 0, y: 0, w: 3, h: 5 },
			{ x: 3, y: 0, w: 3, h: 6 },
			{ x: 0, y: 6, w: 6, h: 4 }
		]);
	});
});
