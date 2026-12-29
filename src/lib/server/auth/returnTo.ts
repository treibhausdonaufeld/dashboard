/** Open-redirect protection: only same-origin, path-absolute targets survive. */
export function safeReturnTo(value: string | null | undefined, fallback = '/'): string {
	if (!value || typeof value !== 'string' || value.length > 2000) return fallback;
	// Reject protocol-relative ("//evil"), backslash tricks and control characters.
	if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return fallback;
	// eslint-disable-next-line no-control-regex -- control characters are exactly what we reject
	if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
	try {
		const url = new URL(value, 'https://dashboard.invalid');
		if (url.origin !== 'https://dashboard.invalid') return fallback;
		if (url.pathname.startsWith('/auth/') && url.pathname !== '/auth/done') return fallback;
		return url.pathname + url.search + url.hash;
	} catch {
		return fallback;
	}
}
