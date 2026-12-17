/**
 * Tiny in-process metrics (Prometheus text format) with route/source/status
 * labels only — never user identifiers or content. Served at /metrics only
 * with METRICS_TOKEN.
 */
const requests = new Map<string, { count: number; sumMs: number }>();
const widgetFetches = new Map<string, { count: number; sumMs: number }>();
const startedAt = Date.now();

function bump(map: Map<string, { count: number; sumMs: number }>, key: string, ms: number) {
	const entry = map.get(key) ?? { count: 0, sumMs: 0 };
	entry.count += 1;
	entry.sumMs += ms;
	map.set(key, entry);
}

export function recordRequest(route: string, status: number, ms: number): void {
	bump(requests, `route="${route.replace(/"/g, '')}",status="${Math.floor(status / 100)}xx"`, ms);
}

export function recordWidgetFetch(source: string, outcome: string, ms: number): void {
	bump(widgetFetches, `source="${source}",outcome="${outcome}"`, ms);
}

export function renderMetrics(migrations: number): string {
	const lines = [
		'# TYPE dashboard_process_start_time_seconds gauge',
		`dashboard_process_start_time_seconds ${Math.floor(startedAt / 1000)}`,
		'# TYPE dashboard_migrations_applied gauge',
		`dashboard_migrations_applied ${migrations}`,
		'# TYPE dashboard_http_requests_total counter'
	];
	for (const [labels, v] of requests)
		lines.push(`dashboard_http_requests_total{${labels}} ${v.count}`);
	lines.push('# TYPE dashboard_http_request_duration_ms_sum counter');
	for (const [labels, v] of requests)
		lines.push(`dashboard_http_request_duration_ms_sum{${labels}} ${Math.round(v.sumMs)}`);
	lines.push('# TYPE dashboard_widget_fetch_total counter');
	for (const [labels, v] of widgetFetches)
		lines.push(`dashboard_widget_fetch_total{${labels}} ${v.count}`);
	lines.push('# TYPE dashboard_widget_fetch_duration_ms_sum counter');
	for (const [labels, v] of widgetFetches)
		lines.push(`dashboard_widget_fetch_duration_ms_sum{${labels}} ${Math.round(v.sumMs)}`);
	return lines.join('\n') + '\n';
}
