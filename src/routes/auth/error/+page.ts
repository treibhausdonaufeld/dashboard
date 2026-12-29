export const load = ({ url }) => ({ reason: url.searchParams.get('reason') ?? 'unknown' });
