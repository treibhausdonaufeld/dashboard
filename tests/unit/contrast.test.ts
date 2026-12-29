import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** WCAG 2.2 AA contrast for the semantic token pairs used by components. */
const css = readFileSync(new URL('../../src/lib/styles/tokens.css', import.meta.url), 'utf8');

function block(selector: string): Record<string, string> {
	const start = css.indexOf(selector);
	const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
	return Object.fromEntries(
		[...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!])
	);
}

function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function ratio(a: string, b: string): number {
	const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (l1! + 0.05) / (l2! + 0.05);
}

const TEXT_PAIRS: [string, string][] = [
	['ink', 'bg'],
	['ink', 'surface'],
	['ink', 'surface-2'],
	['muted', 'bg'],
	['muted', 'surface'],
	['primary', 'surface'],
	['primary', 'bg'],
	['primary', 'surface-2'],
	['link', 'surface'],
	['on-primary', 'primary'],
	['accent-ink', 'accent-soft'],
	['err', 'err-bg'],
	['err', 'surface'],
	['ok-ink', 'ok-bg'],
	['sidebar-ink', 'sidebar-bg'],
	['sidebar-muted', 'sidebar-bg'],
	['sidebar-ink', 'sidebar-active']
];

describe.each([
	['light', block(':root {')],
	['dark', block(":root[data-theme='dark']")]
])('%s theme', (_name, tokens) => {
	it.each(TEXT_PAIRS)('%s on %s meets 4.5:1', (fg, bg) => {
		expect(tokens[fg], fg).toBeDefined();
		expect(tokens[bg], bg).toBeDefined();
		expect(ratio(tokens[fg]!, tokens[bg]!)).toBeGreaterThanOrEqual(4.5);
	});

	it('focus ring is visible against the page (3:1)', () => {
		expect(ratio(tokens.focus!, tokens.bg!)).toBeGreaterThanOrEqual(3);
	});
});

it('system dark mode mirrors the explicit dark theme', () => {
	const media = css.slice(css.indexOf('@media (prefers-color-scheme: dark)'));
	const explicit = block(":root[data-theme='dark']");
	for (const [key, value] of Object.entries(explicit))
		expect(media, key).toContain(`--${key}: ${value}`);
});
