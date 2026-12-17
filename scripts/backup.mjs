#!/usr/bin/env node
/**
 * SQLite-safe online backup (PLAN.md §19.6). Safe while the server is running:
 * uses the SQLite backup API, then verifies the copy with an integrity check.
 *
 *   docker exec dashboard node scripts/backup.mjs /data/backups/dashboard-$(date +%F).db
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const source = process.env.DATABASE_PATH ?? '/data/dashboard.db';
const target = process.argv[2];
if (!target) {
	console.error('usage: node scripts/backup.mjs <target-file>');
	process.exit(2);
}
mkdirSync(dirname(target), { recursive: true });
const db = new Database(source, { readonly: true, fileMustExist: true });
await db.backup(target);
db.close();
const copy = new Database(target, { readonly: true });
const result = copy.pragma('integrity_check', { simple: true });
const migrations = copy
	.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = '__drizzle_migrations'")
	.get();
copy.close();
if (result !== 'ok') {
	console.error(`backup integrity check failed: ${result}`);
	process.exit(1);
}
console.log(
	JSON.stringify({ backup: target, integrity: result, hasMigrationTable: migrations.n === 1 })
);
