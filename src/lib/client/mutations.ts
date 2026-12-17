/**
 * Serializes dashboard mutations so every request carries the latest
 * revision and layout saves never race widget edits (PLAN.md §10.4).
 */
export class MutationQueue {
	private chain: Promise<unknown> = Promise.resolve();
	private pending = 0;

	run<T>(task: () => Promise<T>): Promise<T> {
		this.pending++;
		const next = this.chain.then(task, task);
		this.chain = next.catch(() => undefined).finally(() => this.pending--);
		return next;
	}

	get busy(): boolean {
		return this.pending > 0;
	}
}

/** Merges queued layout changes so only the newest rect per widget/breakpoint is sent. */
export function mergeChanges<T extends { widgetId: string; breakpoint: string }>(
	existing: T[],
	incoming: T[]
): T[] {
	const map = new Map<string, T>();
	for (const change of [...existing, ...incoming])
		map.set(`${change.widgetId}|${change.breakpoint}`, change);
	return [...map.values()];
}
