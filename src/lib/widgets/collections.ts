/**
 * Finds "the same" Nextcloud calendar or address book for different users.
 *
 * Collection ids are hrefs inside a user's own home, so a selection made by
 * the admin of the shared dashboard never matches another member's ids. A
 * collection `team` of `anna` is `…/anna/team/` for Anna and
 * `…/ben/team_shared_by_anna/` for Ben. Only collections the current user can
 * already see are ever returned.
 */
function parts(id: string): { uri: string; canonical: string } {
	const segments = id.split('/').filter(Boolean);
	const uri = segments.pop() ?? '';
	const home = segments.pop() ?? '';
	const shared = /^(.+)_shared_by_(.+)$/.exec(uri);
	return { uri, canonical: shared ? `${shared[2]}/${shared[1]}` : `${home}/${uri}` };
}

export function matchCollection<T extends { id: string }>(
	available: T[],
	id: string
): T | undefined {
	const exact = available.find((item) => item.id === id);
	if (exact || !id.includes('/')) return exact;
	const wanted = parts(id);
	return (
		available.find((item) => parts(item.id).canonical === wanted.canonical) ??
		// Same name in the user's own home: `personal`, generated calendars, …
		available.find((item) => parts(item.id).uri === wanted.uri)
	);
}
