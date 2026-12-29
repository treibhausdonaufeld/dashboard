/**
 * Bounded in-memory cache with fresh/stale windows (stale-while-revalidate
 * on transient failures). Private entries are keyed by user; nothing is
 * persisted.
 */
export interface CacheEntry<T> {
	value: T;
	storedAt: number;
	freshUntil: number;
	staleUntil: number;
}

export class TtlCache<T> {
	readonly #map = new Map<string, CacheEntry<T>>();

	constructor(readonly maxEntries = 2000) {}

	get(key: string, now = Date.now()): CacheEntry<T> | undefined {
		const entry = this.#map.get(key);
		if (!entry) return undefined;
		if (entry.staleUntil <= now) {
			this.#map.delete(key);
			return undefined;
		}
		// refresh LRU position
		this.#map.delete(key);
		this.#map.set(key, entry);
		return entry;
	}

	set(
		key: string,
		value: T,
		freshMs: number,
		staleMs = freshMs * 10,
		now = Date.now()
	): CacheEntry<T> {
		const entry = {
			value,
			storedAt: now,
			freshUntil: now + freshMs,
			staleUntil: now + Math.max(freshMs, staleMs)
		};
		this.#map.delete(key);
		this.#map.set(key, entry);
		while (this.#map.size > this.maxEntries) this.#map.delete(this.#map.keys().next().value!);
		return entry;
	}

	delete(key: string): void {
		this.#map.delete(key);
	}

	deletePrefix(prefix: string): void {
		for (const key of this.#map.keys()) if (key.startsWith(prefix)) this.#map.delete(key);
	}

	get size(): number {
		return this.#map.size;
	}

	clear(): void {
		this.#map.clear();
	}
}

/** Stable JSON for cache keys (sorted object keys). */
export function stableKey(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
	if (value && typeof value === 'object') {
		return `{${Object.keys(value)
			.sort()
			.map((k) => `${JSON.stringify(k)}:${stableKey((value as Record<string, unknown>)[k])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value);
}
