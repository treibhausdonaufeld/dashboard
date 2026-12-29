/** de-AT date formatting with exact accessible timestamps. */
const cache = new Map<string, Intl.DateTimeFormat>();

function fmt(
	locale: string,
	timeZone: string,
	options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
	const key = `${locale}|${timeZone}|${JSON.stringify(options)}`;
	let f = cache.get(key);
	if (!f) {
		f = new Intl.DateTimeFormat(locale, { timeZone, ...options });
		cache.set(key, f);
	}
	return f;
}

export interface Fmt {
	locale: string;
	timeZone: string;
}

/** Date-only strings (YYYY-MM-DD) are calendar dates, never shifted by timezone. */
function toDate(value: string): { date: Date; dateOnly: boolean } {
	if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		const [y, m, d] = value.split('-').map(Number);
		return { date: new Date(Date.UTC(y!, m! - 1, d!, 12)), dateOnly: true };
	}
	return { date: new Date(value), dateOnly: false };
}

export function dayParts(value: string, f: Fmt) {
	const { date, dateOnly } = toDate(value);
	const tz = dateOnly ? 'UTC' : f.timeZone;
	return {
		day: fmt(f.locale, tz, { day: 'numeric' }).format(date),
		weekday: fmt(f.locale, tz, { weekday: 'short' }).format(date),
		month: fmt(f.locale, tz, { month: 'short' }).format(date)
	};
}

export function formatTime(value: string, f: Fmt): string {
	return fmt(f.locale, f.timeZone, { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function formatDate(value: string, f: Fmt, withYear = false): string {
	const { date, dateOnly } = toDate(value);
	return fmt(f.locale, dateOnly ? 'UTC' : f.timeZone, {
		day: 'numeric',
		month: 'short',
		...(withYear ? { year: 'numeric' } : {})
	}).format(date);
}

export function formatFull(value: string, f: Fmt): string {
	const { date, dateOnly } = toDate(value);
	return dateOnly
		? fmt(f.locale, 'UTC', { dateStyle: 'full' }).format(date)
		: fmt(f.locale, f.timeZone, { dateStyle: 'full', timeStyle: 'short' }).format(date);
}

export function relative(value: string, f: Fmt, now = Date.now()): string {
	const diff = new Date(value).getTime() - now;
	const rtf = new Intl.RelativeTimeFormat(f.locale, { numeric: 'auto' });
	const abs = Math.abs(diff);
	if (abs < 45_000) return rtf.format(0, 'second');
	if (abs < 60_000) return rtf.format(Math.round(diff / 1000), 'second');
	if (abs < 3600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
	if (abs < 86400_000) return rtf.format(Math.round(diff / 3600_000), 'hour');
	return rtf.format(Math.round(diff / 86400_000), 'day');
}
