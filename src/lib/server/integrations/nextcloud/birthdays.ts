/**
 * vCard BDAY parsing and next-occurrence computation.
 *
 * Leap-day rule: a 29 February birthday is shown on 28 February in non-leap
 * years. Partial dates without a year (`--MMDD`, Apple's 1604 placeholder)
 * never produce an age.
 */
import { daysBetween, isLeapYear } from '../time';

export interface ParsedBirthday {
	year: number | null;
	month: number;
	day: number;
}

export interface Contact {
	uid: string | null;
	name: string;
	birthday: ParsedBirthday;
}

function unfold(vcard: string): string[] {
	return vcard.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function unescapeValue(value: string): string {
	return value
		.replace(/\\n/gi, ' ')
		.replace(/\\([,;\\])/g, '$1')
		.trim();
}

export function parseBday(raw: string, params = ''): ParsedBirthday | null {
	const value = raw.trim();
	let year: number | null = null;
	let month: number;
	let day: number;
	let m: RegExpMatchArray | null;
	if ((m = value.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:T.*)?$/))) {
		year = Number(m[1]);
		month = Number(m[2]);
		day = Number(m[3]);
	} else if ((m = value.match(/^--(\d{2})-?(\d{2})$/))) {
		month = Number(m[1]);
		day = Number(m[2]);
	} else {
		return null;
	}
	if (/X-APPLE-OMIT-YEAR/i.test(params) || year === 1604 || year === 0) year = null;
	if (month < 1 || month > 12 || day < 1 || day > 31) return null;
	const daysInMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
	if (day > daysInMonth) return null;
	if (year !== null && month === 2 && day === 29 && !isLeapYear(year)) return null;
	if (year !== null && (year < 1850 || year > 2200)) year = null;
	return { year, month, day };
}

export function parseVCard(vcard: string): Contact | null {
	let name = '';
	let uid: string | null = null;
	let birthday: ParsedBirthday | null = null;
	for (const line of unfold(vcard)) {
		const colon = line.indexOf(':');
		if (colon < 0) continue;
		const head = line.slice(0, colon);
		const value = line.slice(colon + 1);
		const [prop, ...params] = head.split(';');
		const key = prop!.replace(/^item\d+\./i, '').toUpperCase();
		if (key === 'FN') name = unescapeValue(value);
		else if (key === 'UID') uid = value.trim() || null;
		else if (key === 'BDAY') birthday = parseBday(value, params.join(';'));
	}
	if (!birthday || !name) return null;
	return { uid, name: name.slice(0, 120), birthday };
}

/** Next occurrence on or after `today` (YYYY-MM-DD in the user's timezone). */
export function nextOccurrence(
	b: ParsedBirthday,
	today: string
): { date: string; daysUntil: number; turning: number | null } {
	const [ty, tm, td] = today.split('-').map(Number) as [number, number, number];
	const candidate = (year: number) => {
		const day = b.month === 2 && b.day === 29 && !isLeapYear(year) ? 28 : b.day;
		return `${year}-${String(b.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
	};
	let year = ty;
	let date = candidate(year);
	const todayStr = `${ty}-${String(tm).padStart(2, '0')}-${String(td).padStart(2, '0')}`;
	if (date < todayStr) {
		year += 1;
		date = candidate(year);
	}
	return {
		date,
		daysUntil: daysBetween(todayStr, date),
		turning: b.year !== null ? year - b.year : null
	};
}
