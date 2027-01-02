/**
 * Minimal WebDAV/CalDAV/CardDAV client for the current user's collections.
 * All URLs are derived from server discovery; user input only selects among
 * discovered collection hrefs.
 */
import { XMLParser } from 'fast-xml-parser';
import { upstream } from '../http';
import { WidgetError } from '../../widgets/errors';
import { withNextcloudSession } from './session';

const parser = new XMLParser({
	removeNSPrefix: true,
	// Attributes are needed for <cal:comp name="VEVENT"/>.
	ignoreAttributes: false,
	attributeNamePrefix: '@_',
	// Sabre encodes CR in calendar/address data as &#13;.
	htmlEntities: true,
	isArray: (name) => name === 'response' || name === 'propstat' || name === 'comp',
	parseTagValue: false,
	trimValues: true
});

export interface DavResponse {
	href: string;
	props: Record<string, unknown>;
}

export function parseMultistatus(xml: string): DavResponse[] {
	let doc: Record<string, unknown>;
	try {
		doc = parser.parse(xml) as Record<string, unknown>;
	} catch {
		throw new WidgetError('UPSTREAM_INVALID_RESPONSE', 'xml');
	}
	if (doc.multistatus === undefined)
		throw new WidgetError('UPSTREAM_INVALID_RESPONSE', 'no multistatus');
	// Without matches (e.g. no events in range) the element is empty and parses as ''.
	const multistatus = doc.multistatus as { response?: Record<string, unknown>[] } | '';
	return ((multistatus && multistatus.response) || []).map((response) => {
		const props: Record<string, unknown> = {};
		for (const propstat of (response.propstat as Record<string, unknown>[] | undefined) ?? []) {
			const status = String(propstat.status ?? '');
			if (status && !/\s2\d\d\s/.test(status)) continue;
			Object.assign(props, (propstat.prop as Record<string, unknown>) ?? {});
		}
		return { href: decodeURIComponent(String(response.href ?? '')), props };
	});
}

export function hrefOf(value: unknown): string | null {
	if (value && typeof value === 'object' && 'href' in value) {
		const href = (value as { href: unknown }).href;
		return Array.isArray(href) ? text(href[0]) : text(href);
	}
	return null;
}

export function text(value: unknown): string | null {
	if (typeof value === 'string') return value;
	if (typeof value === 'number') return String(value);
	// Elements with attributes parse as { '#text': ..., '@_attr': ... }.
	if (value && typeof value === 'object' && '#text' in value)
		return text((value as { '#text': unknown })['#text']);
	return null;
}

export interface DavContext {
	baseUrl: string; // NEXTCLOUD_INTERNAL_URL
	token: string;
	/** Dashboard user the Nextcloud session belongs to. */
	userId: string;
}

function absolute(ctx: DavContext, href: string): string {
	const base = new URL(ctx.baseUrl);
	const url = new URL(href, base);
	if (url.origin !== base.origin)
		throw new WidgetError('UPSTREAM_INVALID_RESPONSE', 'foreign href');
	return url.href;
}

export async function davRequest(
	ctx: DavContext,
	method: 'PROPFIND' | 'REPORT',
	href: string,
	body: string,
	depth: '0' | '1'
) {
	const response = await withNextcloudSession(
		ctx,
		{
			url: absolute(ctx, href),
			method,
			headers: {
				'content-type': 'application/xml; charset=utf-8',
				accept: 'application/xml',
				depth
			},
			body
		},
		upstream
	);
	return parseMultistatus(await response.text());
}

const PRINCIPAL = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`;
const HOMES = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><c:calendar-home-set/><card:addressbook-home-set/></d:prop></d:propfind>`;

export async function discoverHomes(
	ctx: DavContext
): Promise<{ calendarHome: string | null; addressBookHome: string | null }> {
	const [root] = await davRequest(ctx, 'PROPFIND', '/remote.php/dav/', PRINCIPAL, '0');
	const principal = hrefOf(root?.props['current-user-principal']);
	if (!principal) throw new WidgetError('UPSTREAM_UNAUTHORIZED', 'no principal');
	const [homes] = await davRequest(ctx, 'PROPFIND', principal, HOMES, '0');
	return {
		calendarHome: hrefOf(homes?.props['calendar-home-set']),
		addressBookHome: hrefOf(homes?.props['addressbook-home-set'])
	};
}

const COLLECTIONS = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/></d:prop></d:propfind>`;

export interface Collection {
	id: string; // href
	name: string;
	color: string | null;
}

function hasType(resourcetype: unknown, type: string): boolean {
	return !!resourcetype && typeof resourcetype === 'object' && type in (resourcetype as object);
}

export async function listCollections(
	ctx: DavContext,
	home: string,
	kind: 'calendar' | 'addressbook'
): Promise<Collection[]> {
	const responses = await davRequest(ctx, 'PROPFIND', home, COLLECTIONS, '1');
	return responses
		.filter((r) => r.href !== home && hasType(r.props.resourcetype, kind))
		.filter((r) => {
			if (kind !== 'calendar') return true;
			const set = r.props['supported-calendar-component-set'] as
				{ comp?: { '@_name'?: string }[] } | undefined;
			// Collections without the property support everything; otherwise require VEVENT.
			if (!set || typeof set !== 'object' || !set.comp?.length) return true;
			return set.comp.some((c) => String(c?.['@_name'] ?? '').toUpperCase() === 'VEVENT');
		})
		.map((r) => {
			const color = text(r.props['calendar-color']);
			return {
				id: r.href,
				name: text(r.props.displayname) || r.href.split('/').filter(Boolean).pop() || r.href,
				color: color && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color) ? color.slice(0, 7) : null
			};
		});
}

function utcStamp(ms: number): string {
	return new Date(ms)
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '');
}

export async function calendarObjects(
	ctx: DavContext,
	href: string,
	startMs: number,
	endMs: number
): Promise<string[]> {
	const body = `<?xml version="1.0"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${utcStamp(startMs)}" end="${utcStamp(endMs)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
	const responses = await davRequest(ctx, 'REPORT', href, body, '1');
	return responses.map((r) => text(r.props['calendar-data'])).filter((v): v is string => !!v);
}

export async function birthdayCards(ctx: DavContext, href: string): Promise<string[]> {
	const body = `<?xml version="1.0"?><card:addressbook-query xmlns:d="DAV:" xmlns:card="urn:ietf:params:xml:ns:carddav"><d:prop><card:address-data><card:prop name="UID"/><card:prop name="FN"/><card:prop name="BDAY"/></card:address-data></d:prop><card:filter><card:prop-filter name="BDAY"/></card:filter></card:addressbook-query>`;
	const responses = await davRequest(ctx, 'REPORT', href, body, '1');
	return responses.map((r) => text(r.props['address-data'])).filter((v): v is string => !!v);
}
