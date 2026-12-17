/**
 * Minimal structured JSON logger. Never pass tokens, cookies, email subjects,
 * contact values or upstream payloads; `redact()` scrubs common secret keys
 * as a second line of defence.
 */
import { getConfig } from './config';

type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_SUFFIX =
	/(token|secret|password|authorization|cookie|verifier|nonce|assertion|subject|email|body)$/;
const SECRET_EXACT = new Set(['code', 'state', 'key']);

function isSecretKey(key: string): boolean {
	const k = key.toLowerCase().replace(/[^a-z0-9]/g, '');
	return SECRET_EXACT.has(k) || SECRET_SUFFIX.test(k);
}

export function redact(value: unknown, depth = 0): unknown {
	if (depth > 4 || value === null || typeof value !== 'object') return value;
	if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
	return Object.fromEntries(
		Object.entries(value as Record<string, unknown>).map(([key, item]) => [
			key,
			isSecretKey(key) ? '[redacted]' : redact(item, depth + 1)
		])
	);
}

function threshold(): number {
	try {
		return order[getConfig().logLevel];
	} catch {
		return order.info;
	}
}

function write(level: Level, msg: string, fields: Record<string, unknown> = {}) {
	if (order[level] < threshold()) return;
	const line = JSON.stringify({
		time: new Date().toISOString(),
		level,
		msg,
		...(redact(fields) as Record<string, unknown>)
	});
	if (level === 'error' || level === 'warn') process.stderr.write(line + '\n');
	else process.stdout.write(line + '\n');
}

export const log = {
	debug: (msg: string, fields?: Record<string, unknown>) => write('debug', msg, fields),
	info: (msg: string, fields?: Record<string, unknown>) => write('info', msg, fields),
	warn: (msg: string, fields?: Record<string, unknown>) => write('warn', msg, fields),
	error: (msg: string, fields?: Record<string, unknown>) => write('error', msg, fields)
};
