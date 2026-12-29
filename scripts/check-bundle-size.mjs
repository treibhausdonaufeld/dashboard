/**
 * Fails when the client JavaScript grows past the budget from PLAN.md §16
 * (initial dashboard JS ≈ 200 KB gzip). Run after `pnpm build`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = 'build/client/_app/immutable';
const TOTAL_BUDGET = 200 * 1024;
const CHUNK_BUDGET = 90 * 1024;

function walk(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : path.endsWith('.js') ? [path] : [];
	});
}

const files = walk(ROOT).map((path) => ({ path, gz: gzipSync(readFileSync(path)).length }));
const total = files.reduce((sum, f) => sum + f.gz, 0);
const tooBig = files.filter((f) => f.gz > CHUNK_BUDGET);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

for (const f of files.sort((a, b) => b.gz - a.gz).slice(0, 5))
	console.log(`${kb(f.gz).padStart(9)}  ${f.path}`);
console.log(`total client JS (gzip): ${kb(total)} / budget ${kb(TOTAL_BUDGET)}`);
if (total > TOTAL_BUDGET || tooBig.length) {
	console.error('Bundle budget exceeded.');
	process.exit(1);
}
