/** Normalized widget/integration errors (PLAN.md §7.6, §13.4). */
import type { WidgetStatus } from '#lib/widgets/meta.ts';

export type WidgetErrorCode =
	| 'UPSTREAM_UNAVAILABLE'
	| 'UPSTREAM_TIMEOUT'
	| 'UPSTREAM_UNAUTHORIZED'
	| 'UPSTREAM_UNSUPPORTED'
	| 'UPSTREAM_INVALID_RESPONSE'
	| 'NOT_CONFIGURED'
	| 'RATE_LIMITED'
	| 'SERVICE_ACCOUNT_REJECTED'
	| 'ROOM_NOT_JOINED'
	| 'ROOM_ENCRYPTED';

const STATUS: Record<WidgetErrorCode, WidgetStatus> = {
	UPSTREAM_UNAVAILABLE: 'unavailable',
	UPSTREAM_TIMEOUT: 'unavailable',
	UPSTREAM_INVALID_RESPONSE: 'unavailable',
	UPSTREAM_UNAUTHORIZED: 'unauthorized',
	UPSTREAM_UNSUPPORTED: 'unsupported',
	NOT_CONFIGURED: 'not_configured',
	RATE_LIMITED: 'unavailable',
	SERVICE_ACCOUNT_REJECTED: 'unavailable',
	ROOM_NOT_JOINED: 'unavailable',
	ROOM_ENCRYPTED: 'unavailable'
};

const MESSAGES: Record<WidgetErrorCode, string> = {
	UPSTREAM_UNAVAILABLE: 'Die Quelle ist gerade nicht erreichbar.',
	UPSTREAM_TIMEOUT: 'Die Quelle antwortet gerade zu langsam.',
	UPSTREAM_INVALID_RESPONSE: 'Die Quelle hat eine unerwartete Antwort geliefert.',
	UPSTREAM_UNAUTHORIZED: 'Zugriff verweigert. Bitte neu anmelden.',
	UPSTREAM_UNSUPPORTED: 'Die installierte Version der Quelle unterstützt dieses Widget nicht.',
	NOT_CONFIGURED: 'Dieses Widget muss noch eingerichtet werden.',
	RATE_LIMITED: 'Bitte kurz warten, bevor du erneut aktualisierst.',
	SERVICE_ACCOUNT_REJECTED:
		'Das Dashboard hat gerade keinen Zugang zu dieser Quelle. Bitte gib den Admins Bescheid.',
	ROOM_NOT_JOINED: 'Das Dashboard hat keinen Zugang zu diesem Kanal.',
	ROOM_ENCRYPTED: 'Dieser Kanal ist verschlüsselt und kann hier nicht angezeigt werden.'
};

export class WidgetError extends Error {
	constructor(
		readonly code: WidgetErrorCode,
		readonly detail: string = '',
		readonly upstreamStatus?: number
	) {
		super(MESSAGES[code]);
	}
	get status(): WidgetStatus {
		return STATUS[this.code];
	}
	get httpStatus(): number {
		if (this.code === 'UPSTREAM_UNAUTHORIZED') return 403;
		if (this.code === 'NOT_CONFIGURED') return 400;
		if (this.code === 'UPSTREAM_UNSUPPORTED') return 501;
		if (this.code === 'RATE_LIMITED') return 429;
		return this.code === 'UPSTREAM_TIMEOUT' ? 504 : 502;
	}
	get retryable(): boolean {
		return (
			this.code === 'UPSTREAM_UNAVAILABLE' ||
			this.code === 'UPSTREAM_TIMEOUT' ||
			this.code === 'RATE_LIMITED'
		);
	}
}
