/** Timezone helpers based on Intl (no tz database dependency). */

export function isValidTimeZone(tz: string): boolean {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: tz });
		return true;
	} catch {
		return false;
	}
}

function offsetMs(utcMs: number, tz: string): number {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone: tz,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit'
	}).formatToParts(new Date(utcMs));
	const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
	const asUtc = Date.UTC(
		get('year'),
		get('month') - 1,
		get('day'),
		get('hour'),
		get('minute'),
		get('second')
	);
	return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/** Wall-clock time in `tz` → UTC epoch ms (handles DST; gaps resolve forward). */
export function zonedToUtc(
	y: number,
	m: number,
	d: number,
	h: number,
	mi: number,
	s: number,
	tz: string
): number {
	const guess = Date.UTC(y, m - 1, d, h, mi, s);
	const first = guess - offsetMs(guess, tz);
	const second = guess - offsetMs(first, tz);
	return second;
}

/** Calendar date (YYYY-MM-DD) of an instant in `tz`. */
export function localDate(utcMs: number, tz: string): string {
	return new Intl.DateTimeFormat('en-CA', {
		timeZone: tz,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).format(new Date(utcMs));
}

export function daysBetween(fromIsoDate: string, toIsoDate: string): number {
	const [fy, fm, fd] = fromIsoDate.split('-').map(Number);
	const [ty, tm, td] = toIsoDate.split('-').map(Number);
	return Math.round((Date.UTC(ty!, tm! - 1, td!) - Date.UTC(fy!, fm! - 1, fd!)) / 86400000);
}

export function isLeapYear(year: number): boolean {
	return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
