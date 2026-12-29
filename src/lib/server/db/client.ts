/**
 * SQLite connection: one process, one connection, WAL, foreign keys on, and
 * pending Drizzle migrations applied before the HTTP listener serves traffic.
 */
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

let instance: Db | undefined;
let migrationError: Error | undefined;

export function migrationsFolder(): string {
	return resolve(process.env.MIGRATIONS_PATH ?? './drizzle');
}

export function openDatabase(path: string, options: { migrate?: boolean } = {}): Db {
	if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
	const sqlite = new Database(path);
	sqlite.pragma('journal_mode = WAL');
	sqlite.pragma('foreign_keys = ON');
	sqlite.pragma('busy_timeout = 5000');
	sqlite.pragma('synchronous = NORMAL');
	const db = drizzle(sqlite, { schema }) as Db;
	if (options.migrate !== false) migrate(db, { migrationsFolder: migrationsFolder() });
	return db;
}

export function initDatabase(path: string): Db {
	if (instance) return instance;
	try {
		instance = openDatabase(path);
		migrationError = undefined;
	} catch (error) {
		migrationError = error as Error;
		throw error;
	}
	return instance;
}

export function getDb(): Db {
	if (!instance) throw new Error('Database not initialised');
	return instance;
}

export function setDbForTests(db: Db | undefined): void {
	instance = db;
}

export function isReady(): boolean {
	if (!instance || migrationError) return false;
	try {
		instance.$client.prepare('SELECT 1').get();
		return true;
	} catch {
		return false;
	}
}

export function appliedMigrationCount(): number {
	try {
		const row = instance?.$client
			.prepare('SELECT COUNT(*) AS n FROM __drizzle_migrations')
			.get() as { n: number } | undefined;
		return row?.n ?? 0;
	} catch {
		return 0;
	}
}

export function closeDatabase(): void {
	instance?.$client.close();
	instance = undefined;
}
