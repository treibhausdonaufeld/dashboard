/**
 * ICS → occurrences within a time range: recurrence rules, EXDATE,
 * RECURRENCE-ID overrides, cancelled instances, all-day events, VTIMEZONE
 * definitions and floating times (interpreted in the user's timezone).
 */
import ICAL from 'ical.js';
import { isValidTimeZone, localDate, zonedToUtc } from '../time';

export interface Occurrence {
	uid: string;
	title: string;
	startMs: number;
	endMs: number;
	allDay: boolean;
	startDate: string | null; // YYYY-MM-DD for all-day events
	endDate: string | null; // exclusive end date for all-day events
	location: string | null;
	description: string | null;
}

/** Cheap iterations (before the range) are bounded separately from expanded occurrences. */
const MAX_ITERATIONS = 200_000;
const MAX_EXPANDED = 2000;
const DAY_MS = 86_400_000;

function toUtcMs(time: ICAL.Time, userTz: string): number {
	if (time.isDate) return zonedToUtc(time.year, time.month, time.day, 0, 0, 0, userTz);
	const tzid = time.zone?.tzid ?? 'floating';
	if (tzid === 'UTC' || tzid === 'Z')
		return Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
	if (tzid !== 'floating' && time.zone && time.zone !== ICAL.Timezone.localTimezone)
		return time.toJSDate().getTime();
	const tz = tzid !== 'floating' && isValidTimeZone(tzid) ? tzid : userTz;
	return zonedToUtc(time.year, time.month, time.day, time.hour, time.minute, time.second, tz);
}

function isoDate(time: ICAL.Time): string {
	return `${String(time.year).padStart(4, '0')}-${String(time.month).padStart(2, '0')}-${String(time.day).padStart(2, '0')}`;
}

function plain(value: unknown, max: number): string | null {
	if (typeof value !== 'string') return null;
	const cleaned = value.replace(/\s+/g, ' ').trim();
	if (!cleaned) return null;
	return cleaned.length > max ? cleaned.slice(0, max - 1).trimEnd() + '…' : cleaned;
}

function registerTimezones(root: ICAL.Component): void {
	for (const vtz of root.getAllSubcomponents('vtimezone')) {
		try {
			const tz = new ICAL.Timezone(vtz);
			if (tz.tzid && !ICAL.TimezoneService.has(tz.tzid)) ICAL.TimezoneService.register(tz, tz.tzid);
		} catch {
			// ignore broken timezone definitions; times fall back to Intl/user tz
		}
	}
}

function occurrence(
	event: ICAL.Event,
	start: ICAL.Time,
	end: ICAL.Time | null,
	userTz: string
): Occurrence {
	const allDay = start.isDate;
	const startMs = toUtcMs(start, userTz);
	let endMs: number;
	let endDate: string | null = null;
	if (end) endMs = toUtcMs(end, userTz);
	else if (allDay) endMs = startMs + 86400000;
	else endMs = startMs;
	if (allDay) {
		const e = end ?? start.clone();
		if (!end) e.adjust(1, 0, 0, 0);
		endDate = isoDate(e);
	}
	return {
		uid: event.uid ?? '',
		title: plain(event.summary, 200) ?? '(ohne Titel)',
		startMs,
		endMs: Math.max(endMs, startMs),
		allDay,
		startDate: allDay ? isoDate(start) : null,
		endDate,
		location: plain(event.location, 200),
		description: plain(event.description, 300)
	};
}

function cancelled(component: ICAL.Component): boolean {
	return String(component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED';
}

/** Expands one calendar object resource. Malformed data yields no occurrences. */
export function expandIcs(
	ics: string,
	rangeStartMs: number,
	rangeEndMs: number,
	userTz: string
): Occurrence[] {
	let root: ICAL.Component;
	try {
		root = new ICAL.Component(ICAL.parse(ics));
	} catch {
		return [];
	}
	registerTimezones(root);
	const vevents = root.getAllSubcomponents('vevent');
	const masters = vevents.filter((v) => !v.hasProperty('recurrence-id'));
	const exceptions = vevents.filter((v) => v.hasProperty('recurrence-id'));
	const results: Occurrence[] = [];
	const overlaps = (o: Occurrence) =>
		(o.endMs > rangeStartMs && o.startMs < rangeEndMs) ||
		(o.startMs === o.endMs && o.startMs >= rangeStartMs && o.startMs < rangeEndMs);

	for (const master of masters) {
		let event: ICAL.Event;
		try {
			const own = exceptions.filter(
				(e) => e.getFirstPropertyValue('uid') === master.getFirstPropertyValue('uid')
			);
			event = new ICAL.Event(master, { exceptions: own, strictExceptions: true });
		} catch {
			continue;
		}
		if (!event.startDate) continue;
		if (!event.isRecurring()) {
			if (cancelled(master)) continue;
			const o = occurrence(event, event.startDate, event.endDate ?? null, userTz);
			if (overlaps(o)) results.push(o);
			continue;
		}
		const iterator = event.iterator();
		const spanMs = Math.max(
			0,
			event.endDate ? toUtcMs(event.endDate, userTz) - toUtcMs(event.startDate, userTz) : 0
		);
		let next: ICAL.Time | null;
		let guard = 0;
		let expanded = 0;
		while ((next = iterator.next()) && guard++ < MAX_ITERATIONS && expanded < MAX_EXPANDED) {
			// Skip occurrences that end well before the range without expanding them
			// (a day of slack covers exceptions moved by a few hours).
			if (toUtcMs(next, userTz) + spanMs + DAY_MS < rangeStartMs) continue;
			expanded++;
			const details = event.getOccurrenceDetails(next);
			const instance = details.item;
			if (cancelled(instance.component)) continue;
			const o = occurrence(instance, details.startDate, details.endDate ?? null, userTz);
			if (o.startMs >= rangeEndMs && toUtcMs(next, userTz) >= rangeEndMs) break;
			if (overlaps(o)) results.push(o);
		}
	}
	// Orphan overrides (exception without master in this resource).
	for (const exception of exceptions) {
		const uid = exception.getFirstPropertyValue('uid');
		if (masters.some((m) => m.getFirstPropertyValue('uid') === uid) || cancelled(exception))
			continue;
		try {
			const event = new ICAL.Event(exception);
			const o = occurrence(event, event.startDate, event.endDate ?? null, userTz);
			if (overlaps(o)) results.push(o);
		} catch {
			// skip
		}
	}
	return results;
}

export function sortOccurrences(items: Occurrence[]): Occurrence[] {
	return items.sort(
		(a, b) =>
			a.startMs - b.startMs ||
			Number(b.allDay) - Number(a.allDay) ||
			a.title.localeCompare(b.title, 'de')
	);
}

export { localDate };
