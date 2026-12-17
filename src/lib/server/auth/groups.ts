/** Group checks against the `groups` claim; fail closed on malformed input. */
export function claimGroups(claims: Record<string, unknown>): string[] {
	const raw = claims.groups;
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((g): g is string => typeof g === 'string' && g.length > 0 && g.length < 200)
		.slice(0, 200);
}

/** Empty `required` means: any authenticated user (Authentik's app policy still applies). */
export function hasRequiredGroup(groups: string[], required: string[]): boolean {
	if (required.length === 0) return true;
	const set = new Set(groups);
	return required.some((group) => set.has(group));
}
