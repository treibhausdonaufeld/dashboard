// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Error {
			code?: string;
			requestId?: string;
		}
		interface Locals {
			requestId: string;
			user: {
				id: string;
				username: string | null;
				displayName: string | null;
				email: string | null;
				groups: string[];
				isAdmin: boolean;
			} | null;
			session: { id: string; csrfToken: string } | null;
			embed: boolean;
		}
	}
}

export {};
