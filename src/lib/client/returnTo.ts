/** Client-side mirror of the server's same-origin return path check. */
export function safeReturnTo(value: string | null, fallback = '/'): string {
	if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
		return fallback;
	if (value.startsWith('/auth/') && !value.startsWith('/auth/done')) return fallback;
	return value;
}
