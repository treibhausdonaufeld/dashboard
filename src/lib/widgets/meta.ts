/**
 * Client-safe widget registry: presentation metadata, size constraints,
 * configuration field descriptors and the normalized data shapes. Validation
 * schemas and data adapters live server-side (src/lib/server/widgets).
 */

export const BREAKPOINTS = ['mobile', 'tablet', 'desktop'] as const;
export type Breakpoint = (typeof BREAKPOINTS)[number];
export const GRID_COLUMNS: Record<Breakpoint, number> = { mobile: 1, tablet: 6, desktop: 12 };
/** Viewport widths (px) at which the grid switches to the next breakpoint. */
export const BREAKPOINT_MIN_WIDTH: Record<Breakpoint, number> = {
	mobile: 0,
	tablet: 640,
	desktop: 1100
};

export function breakpointForWidth(width: number): Breakpoint {
	if (width >= BREAKPOINT_MIN_WIDTH.desktop) return 'desktop';
	if (width >= BREAKPOINT_MIN_WIDTH.tablet) return 'tablet';
	return 'mobile';
}

export const WIDGET_TYPES = [
	'nextcloud-calendar',
	'nextcloud-birthdays',
	'bot-decisions',
	'bot-protocols',
	'meldesystem-issues',
	'nextcloud-mail',
	'nextcloud-polls',
	'matrix-messages'
] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

export function isWidgetType(value: string): value is WidgetType {
	return (WIDGET_TYPES as readonly string[]).includes(value);
}

export type OptionsKind =
	'calendars' | 'addressbooks' | 'accounts' | 'mailboxes' | 'groups' | 'rooms';

export type FieldDescriptor =
	| {
			key: string;
			kind: 'number';
			label: string;
			min: number;
			max: number;
			step?: number;
			unit?: string;
	  }
	| { key: string; kind: 'boolean'; label: string }
	| { key: string; kind: 'select'; label: string; choices: { value: string; label: string }[] }
	| {
			key: string;
			kind: 'source';
			label: string;
			optionsKind: OptionsKind;
			allLabel: string;
			/** The choices exist for one user only, so the shared dashboard always uses 'all'. */
			perUser?: boolean;
	  }
	| {
			key: string;
			kind: 'sourceSingle';
			label: string;
			optionsKind: OptionsKind;
			/** Missing when exactly one source has to be chosen. */
			allLabel?: string;
			/** The widget title follows the choice until the user enters their own. */
			namesWidget?: boolean;
	  };

export interface SizeConstraint {
	w: number;
	h: number;
	minW: number;
	minH: number;
	maxW: number;
	maxH: number;
}

export interface WidgetMeta {
	type: WidgetType;
	name: string;
	description: string;
	icon: string;
	defaultTitle: string;
	source: 'nextcloud' | 'bot' | 'meldesystem' | 'matrix';
	sourceLabel: string;
	sizes: Record<Breakpoint, SizeConstraint>;
	minRefreshSeconds: number;
	fields: FieldDescriptor[];
}

const size = (
	w: number,
	h: number,
	maxW: number,
	minW = 1,
	minH = 2,
	maxH = 12
): SizeConstraint => ({
	w,
	h,
	minW,
	minH,
	maxW,
	maxH
});

const standardSizes = (desktopW = 4, h = 5): Record<Breakpoint, SizeConstraint> => ({
	mobile: size(1, h, 1),
	tablet: size(3, h, 6, 2),
	desktop: size(desktopW, h, 12, 3)
});

const count = (max = 50): FieldDescriptor => ({
	key: 'count',
	kind: 'number',
	label: 'Anzahl Einträge',
	min: 1,
	max
});
const refresh = (min: number): FieldDescriptor => ({
	key: 'refreshSeconds',
	kind: 'number',
	label: 'Aktualisierung alle',
	min,
	max: 86400,
	step: 60,
	unit: 'Sekunden'
});

export const WIDGETS: Record<WidgetType, WidgetMeta> = {
	'nextcloud-calendar': {
		type: 'nextcloud-calendar',
		name: 'Kalender',
		description: 'Kommende Termine aus deinen Nextcloud-Kalendern.',
		icon: 'calendar',
		defaultTitle: 'Nächste Termine',
		source: 'nextcloud',
		sourceLabel: 'Nextcloud Kalender',
		sizes: standardSizes(4, 6),
		minRefreshSeconds: 60,
		fields: [
			{
				key: 'calendars',
				kind: 'source',
				label: 'Kalender',
				optionsKind: 'calendars',
				allLabel: 'Alle Kalender'
			},
			count(),
			{ key: 'lookaheadDays', kind: 'number', label: 'Vorschau', min: 1, max: 365, unit: 'Tage' },
			{ key: 'showLocation', kind: 'boolean', label: 'Ort anzeigen' },
			{ key: 'showDescription', kind: 'boolean', label: 'Beschreibung anzeigen' },
			{ key: 'showColor', kind: 'boolean', label: 'Kalenderfarbe anzeigen' },
			refresh(60)
		]
	},
	'nextcloud-birthdays': {
		type: 'nextcloud-birthdays',
		name: 'Geburtstage',
		description: 'Kommende Geburtstage aus deinen Nextcloud-Kontakten.',
		icon: 'cake',
		defaultTitle: 'Geburtstage',
		source: 'nextcloud',
		sourceLabel: 'Nextcloud Kontakte',
		sizes: standardSizes(4, 5),
		minRefreshSeconds: 900,
		fields: [
			{
				key: 'addressBooks',
				kind: 'source',
				label: 'Adressbücher',
				optionsKind: 'addressbooks',
				allLabel: 'Alle Adressbücher'
			},
			count(),
			{ key: 'lookaheadDays', kind: 'number', label: 'Vorschau', min: 1, max: 366, unit: 'Tage' },
			{ key: 'showAge', kind: 'boolean', label: 'Alter anzeigen (nur mit Geburtsjahr)' },
			refresh(900)
		]
	},
	'bot-decisions': {
		type: 'bot-decisions',
		name: 'Beschlüsse',
		description: 'Die neuesten Beschlüsse aus den Protokollen.',
		icon: 'gavel',
		defaultTitle: 'Neueste Beschlüsse',
		source: 'bot',
		sourceLabel: 'Log / Organisation',
		sizes: standardSizes(4, 6),
		minRefreshSeconds: 300,
		fields: [
			{
				key: 'group',
				kind: 'sourceSingle',
				label: 'Gruppe',
				optionsKind: 'groups',
				allLabel: 'Alle Gruppen'
			},
			count(),
			{ key: 'activeOnly', kind: 'boolean', label: 'Nur gültige Beschlüsse' },
			refresh(300)
		]
	},
	'bot-protocols': {
		type: 'bot-protocols',
		name: 'Protokolle',
		description: 'Die Protokolle der letzten Sitzungen.',
		icon: 'file-text',
		defaultTitle: 'Neueste Protokolle',
		source: 'bot',
		sourceLabel: 'Log / Organisation',
		sizes: standardSizes(4, 6),
		minRefreshSeconds: 300,
		fields: [
			{
				key: 'group',
				kind: 'sourceSingle',
				label: 'Gruppe',
				optionsKind: 'groups',
				allLabel: 'Alle Gruppen'
			},
			count(),
			{ key: 'includeFuture', kind: 'boolean', label: 'Künftige Sitzungen einschließen' },
			refresh(300)
		]
	},
	'meldesystem-issues': {
		type: 'meldesystem-issues',
		name: 'Meine Meldungen',
		description: 'Deine offenen Meldungen im Meldesystem.',
		icon: 'wrench',
		defaultTitle: 'Meine offenen Meldungen',
		source: 'meldesystem',
		sourceLabel: 'Meldesystem',
		sizes: standardSizes(4, 5),
		minRefreshSeconds: 60,
		fields: [
			{
				key: 'relation',
				kind: 'select',
				label: 'Welche Meldungen',
				choices: [
					{ value: 'mine', label: 'Meine Meldungen (wie im Meldesystem)' },
					{ value: 'reported', label: 'Nur selbst gemeldet' },
					{ value: 'responsible', label: 'Räume meiner Gruppen' }
				]
			},
			count(),
			refresh(60)
		]
	},
	'nextcloud-mail': {
		type: 'nextcloud-mail',
		name: 'E-Mail',
		description: 'Deine neuesten E-Mails aus Nextcloud Mail (nur Kopfzeilen).',
		icon: 'mail',
		defaultTitle: 'Neueste E-Mails',
		source: 'nextcloud',
		sourceLabel: 'Nextcloud Mail',
		sizes: standardSizes(4, 6),
		minRefreshSeconds: 60,
		fields: [
			{
				key: 'accounts',
				kind: 'source',
				label: 'Konten',
				optionsKind: 'accounts',
				allLabel: 'Alle Konten',
				perUser: true
			},
			{
				key: 'mailboxes',
				kind: 'source',
				label: 'Ordner',
				optionsKind: 'mailboxes',
				allLabel: 'Posteingänge',
				perUser: true
			},
			count(),
			{ key: 'unreadOnly', kind: 'boolean', label: 'Nur ungelesene' },
			refresh(60)
		]
	},
	'nextcloud-polls': {
		type: 'nextcloud-polls',
		name: 'Umfragen',
		description: 'Offene Nextcloud-Umfragen, bei denen du noch nicht abgestimmt hast.',
		icon: 'vote',
		defaultTitle: 'Offene Umfragen',
		source: 'nextcloud',
		sourceLabel: 'Nextcloud Umfragen',
		sizes: standardSizes(4, 5),
		minRefreshSeconds: 60,
		fields: [
			count(),
			{
				key: 'sort',
				kind: 'select',
				label: 'Sortierung',
				choices: [
					{ value: 'newest', label: 'Neueste zuerst' },
					{ value: 'closing', label: 'Bald endend zuerst' }
				]
			},
			refresh(60)
		]
	},
	'matrix-messages': {
		type: 'matrix-messages',
		name: 'Matrix-Kanal',
		description:
			'Die neueste Nachricht aus einem Chat-Kanal. Für mehrere Kanäle mehrmals hinzufügen.',
		icon: 'message-circle',
		defaultTitle: 'Wichtigstes',
		source: 'matrix',
		sourceLabel: 'Matrix-Chat',
		sizes: standardSizes(4, 5),
		minRefreshSeconds: 60,
		fields: [
			{
				key: 'room',
				kind: 'sourceSingle',
				label: 'Kanal',
				optionsKind: 'rooms',
				namesWidget: true
			},
			count(),
			refresh(60)
		]
	}
};

// ---------------------------------------------------------------------------
// Normalized data returned by GET /api/v1/widgets/{id}/data
// ---------------------------------------------------------------------------

export type WidgetStatus =
	'ready' | 'empty' | 'not_configured' | 'unauthorized' | 'unavailable' | 'unsupported';

export interface CalendarEvent {
	id: string;
	title: string;
	start: string;
	end: string | null;
	allDay: boolean;
	inProgress: boolean;
	calendar: { id: string; name: string; color: string | null };
	location: string | null;
	description: string | null;
	url: string;
}
export interface BirthdayItem {
	id: string;
	name: string;
	date: string; // next occurrence, YYYY-MM-DD
	daysUntil: number;
	turning: number | null;
	addressBook: string;
	url: string;
}
export interface DecisionItem {
	id: number;
	title: string;
	text: string;
	date: string | null;
	group: string;
	validUntil: string | null;
	url: string;
}
export interface ProtocolItem {
	id: number;
	title: string;
	date: string | null;
	time: string;
	group: string;
	preview: string;
	attendeeCount: number;
	decisionCount: number;
	url: string;
}
export interface IssueItem {
	id: string;
	title: string;
	status: string;
	statusLabel: string;
	urgency: string;
	urgencyLabel: string;
	room: string | null;
	top: string | null;
	updatedAt: string | null;
	url: string;
}
export interface MailItem {
	id: string;
	from: string;
	subject: string;
	date: string;
	unread: boolean;
	mailbox: string;
	account: string;
	url: string;
}
export interface PollItem {
	id: number;
	title: string;
	owner: string | null;
	created: string | null;
	expire: string | null;
	url: string;
}
export interface MatrixMessageItem {
	id: string;
	sender: string;
	text: string;
	sentAt: string;
	edited: boolean;
	url: string;
}

export interface WidgetDataMap {
	'nextcloud-calendar': { items: CalendarEvent[]; invalidSelections: string[] };
	'nextcloud-birthdays': { items: BirthdayItem[]; invalidSelections: string[] };
	'bot-decisions': { items: DecisionItem[] };
	'bot-protocols': { items: ProtocolItem[] };
	'meldesystem-issues': { items: IssueItem[] };
	'nextcloud-mail': { items: MailItem[]; invalidSelections: string[] };
	'nextcloud-polls': { items: PollItem[] };
	'matrix-messages': { items: MatrixMessageItem[] };
}

export interface WidgetDataResponse<T extends WidgetType = WidgetType> {
	status: WidgetStatus;
	data: WidgetDataMap[T] | null;
	fetchedAt: string;
	sourceFetchedAt: string | null;
	stale: boolean;
	sourceUrl: string;
	error: { code: string; message: string; retryable: boolean; requestId?: string } | null;
}

export interface LayoutRect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface WidgetInstance {
	id: string;
	type: string;
	title: string;
	settings: Record<string, unknown>;
	layouts: Record<Breakpoint, LayoutRect>;
	supported: boolean;
}
