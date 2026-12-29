import { describe, expect, it } from 'vitest';
import {
	nextOccurrence,
	parseBday,
	parseVCard
} from '#lib/server/integrations/nextcloud/birthdays.ts';

describe('parseBday', () => {
	it.each([
		['19850412', { year: 1985, month: 4, day: 12 }],
		['1985-04-12', { year: 1985, month: 4, day: 12 }],
		['--0412', { year: null, month: 4, day: 12 }],
		['--04-12', { year: null, month: 4, day: 12 }],
		['16040412', { year: null, month: 4, day: 12 }],
		['2001-02-29', null],
		['2000-02-29', { year: 2000, month: 2, day: 29 }],
		['nonsense', null]
	])('%s', (raw, expected) => {
		expect(parseBday(raw)).toEqual(expected);
	});
	it('honours X-APPLE-OMIT-YEAR', () => {
		expect(parseBday('1604-03-02', 'X-APPLE-OMIT-YEAR=1604')).toEqual({
			year: null,
			month: 3,
			day: 2
		});
	});
});

describe('parseVCard', () => {
	it('reads folded FN, grouped BDAY and ignores other fields', () => {
		const card =
			'BEGIN:VCARD\r\nVERSION:3.0\r\nUID:abc\r\nFN:Maria\r\n  Muster\\, Jr.\r\nEMAIL:m@example.test\r\nitem1.BDAY;VALUE=date:1990-07-01\r\nEND:VCARD';
		expect(parseVCard(card)).toEqual({
			uid: 'abc',
			name: 'Maria Muster, Jr.',
			birthday: { year: 1990, month: 7, day: 1 }
		});
		expect(parseVCard('BEGIN:VCARD\r\nFN:Ohne\r\nEND:VCARD')).toBeNull();
	});
});

describe('nextOccurrence', () => {
	it('is today when the birthday is today and computes age only with a year', () => {
		expect(nextOccurrence({ year: 1990, month: 12, day: 17 }, '2026-12-17')).toEqual({
			date: '2026-12-17',
			daysUntil: 0,
			turning: 36
		});
		expect(nextOccurrence({ year: null, month: 12, day: 16 }, '2026-12-17')).toMatchObject({
			date: '2027-12-16',
			turning: null
		});
	});
	it('rolls over the year boundary', () => {
		expect(nextOccurrence({ year: 2000, month: 1, day: 2 }, '2026-12-30')).toEqual({
			date: '2027-01-02',
			daysUntil: 3,
			turning: 27
		});
	});
	it('celebrates Feb 29 on Feb 28 in non-leap years', () => {
		expect(nextOccurrence({ year: 2000, month: 2, day: 29 }, '2027-02-01').date).toBe('2027-02-28');
		expect(nextOccurrence({ year: 2000, month: 2, day: 29 }, '2028-02-01').date).toBe('2028-02-29');
	});
});
