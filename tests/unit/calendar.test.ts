import { describe, expect, it } from 'vitest';
import { expandIcs, sortOccurrences } from '#lib/server/integrations/nextcloud/calendar.ts';
import { zonedToUtc } from '#lib/server/integrations/time.ts';

const TZ = 'Europe/Vienna';
const VTIMEZONE = `BEGIN:VTIMEZONE
TZID:Europe/Vienna
BEGIN:DAYLIGHT
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
TZNAME:CEST
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
TZNAME:CET
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE`;

const cal = (body: string) =>
	`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:test\r\n${VTIMEZONE}\r\n${body}\r\nEND:VCALENDAR`;
const iso = (ms: number) => new Date(ms).toISOString();
const range = (from: string, to: string) => [Date.parse(from), Date.parse(to)] as const;

describe('expandIcs', () => {
	it('keeps local wall-clock time across the DST change', () => {
		const ics = cal(`BEGIN:VEVENT
UID:weekly
DTSTART;TZID=Europe/Vienna:20260319T190000
DTEND;TZID=Europe/Vienna:20260319T210000
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:Plenum
END:VEVENT`);
		const [from, to] = range('2026-03-01T00:00:00Z', '2026-04-30T00:00:00Z');
		const occ = expandIcs(ics, from, to, TZ).map((o) => iso(o.startMs));
		expect(occ).toEqual([
			'2026-03-19T18:00:00.000Z',
			'2026-03-26T18:00:00.000Z',
			'2026-04-02T17:00:00.000Z'
		]);
	});

	it('applies moved and cancelled exceptions and EXDATE', () => {
		const ics = cal(`BEGIN:VEVENT
UID:series
DTSTART;TZID=Europe/Vienna:20260105T180000
DTEND;TZID=Europe/Vienna:20260105T190000
RRULE:FREQ=WEEKLY;COUNT=4
EXDATE;TZID=Europe/Vienna:20260119T180000
SUMMARY:Gartengruppe
END:VEVENT
BEGIN:VEVENT
UID:series
RECURRENCE-ID;TZID=Europe/Vienna:20260112T180000
DTSTART;TZID=Europe/Vienna:20260113T200000
DTEND;TZID=Europe/Vienna:20260113T210000
SUMMARY:Gartengruppe (verschoben)
END:VEVENT
BEGIN:VEVENT
UID:series
RECURRENCE-ID;TZID=Europe/Vienna:20260126T180000
DTSTART;TZID=Europe/Vienna:20260126T180000
DTEND;TZID=Europe/Vienna:20260126T190000
STATUS:CANCELLED
SUMMARY:Gartengruppe
END:VEVENT`);
		const [from, to] = range('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z');
		const occ = sortOccurrences(expandIcs(ics, from, to, TZ));
		expect(occ.map((o) => [iso(o.startMs), o.title])).toEqual([
			['2026-01-05T17:00:00.000Z', 'Gartengruppe'],
			['2026-01-13T19:00:00.000Z', 'Gartengruppe (verschoben)']
		]);
	});

	it('treats all-day events as dates in the user timezone with exclusive end', () => {
		const ics = cal(`BEGIN:VEVENT
UID:fest
DTSTART;VALUE=DATE:20260612
DTEND;VALUE=DATE:20260614
SUMMARY:Hoffest
END:VEVENT`);
		const [from, to] = range('2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z');
		const [o] = expandIcs(ics, from, to, TZ);
		expect(o).toMatchObject({ allDay: true, startDate: '2026-06-12', endDate: '2026-06-14' });
		expect(o!.startMs).toBe(zonedToUtc(2026, 6, 12, 0, 0, 0, TZ));
	});

	it('includes events already in progress and excludes past ones', () => {
		const ics = cal(`BEGIN:VEVENT
UID:a
DTSTART:20260310T080000Z
DTEND:20260310T120000Z
SUMMARY:Läuft
END:VEVENT
BEGIN:VEVENT
UID:b
DTSTART:20260309T080000Z
DTEND:20260309T090000Z
SUMMARY:Vorbei
END:VEVENT`);
		const now = Date.parse('2026-03-10T10:00:00Z');
		expect(expandIcs(ics, now, now + 86400_000, TZ).map((o) => o.title)).toEqual(['Läuft']);
	});

	it('reaches the range for long-running daily series', () => {
		const ics = cal(`BEGIN:VEVENT
UID:daily
DTSTART;TZID=Europe/Vienna:20000101T070000
DTEND;TZID=Europe/Vienna:20000101T073000
RRULE:FREQ=DAILY
SUMMARY:Morgenrunde
END:VEVENT`);
		const [from, to] = range('2026-12-17T00:00:00Z', '2026-12-20T00:00:00Z');
		expect(expandIcs(ics, from, to, TZ)).toHaveLength(3);
	});

	it('handles floating times in the user timezone and tolerates garbage', () => {
		const ics = cal(`BEGIN:VEVENT
UID:float
DTSTART:20260801T100000
DTEND:20260801T110000
SUMMARY:Floating
END:VEVENT`);
		const [from, to] = range('2026-07-01T00:00:00Z', '2026-09-01T00:00:00Z');
		expect(iso(expandIcs(ics, from, to, TZ)[0]!.startMs)).toBe('2026-08-01T08:00:00.000Z');
		expect(expandIcs('not ics', from, to, TZ)).toEqual([]);
	});
});
