import { safeReturnTo } from '#lib/client/returnTo.ts';

export const load = ({ url }) => ({ returnTo: safeReturnTo(url.searchParams.get('return_to')) });
