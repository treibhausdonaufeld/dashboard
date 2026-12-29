import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Db } from '../client';
import { userPreferences, users } from '../schema';

export interface Profile {
	issuer: string;
	subject: string;
	username: string | null;
	displayName: string | null;
	email: string | null;
}

export type UserRow = typeof users.$inferSelect;
export type PreferencesRow = typeof userPreferences.$inferSelect;

/** Upserts by (issuer, subject); email/username are profile data only. */
export function upsertUser(
	db: Db,
	profile: Profile,
	now = Date.now()
): { user: UserRow; created: boolean } {
	const existing = db
		.select()
		.from(users)
		.where(and(eq(users.issuer, profile.issuer), eq(users.subject, profile.subject)))
		.get();
	if (existing) {
		db.update(users)
			.set({
				username: profile.username,
				displayName: profile.displayName,
				email: profile.email,
				updatedAt: now,
				lastLoginAt: now
			})
			.where(eq(users.id, existing.id))
			.run();
		return { user: { ...existing, ...profile, updatedAt: now, lastLoginAt: now }, created: false };
	}
	const user: UserRow = {
		id: randomUUID(),
		...profile,
		createdAt: now,
		updatedAt: now,
		lastLoginAt: now
	};
	db.insert(users).values(user).run();
	return { user, created: true };
}

export function getUser(db: Db, id: string): UserRow | undefined {
	return db.select().from(users).where(eq(users.id, id)).get();
}

export function getPreferences(db: Db, userId: string): PreferencesRow | undefined {
	return db.select().from(userPreferences).where(eq(userPreferences.userId, userId)).get();
}

export type PreferencesPatch = Partial<
	Pick<
		PreferencesRow,
		'theme' | 'locale' | 'timezone' | 'sidebarCollapsed' | 'installNoteDismissed'
	>
>;

export function updatePreferences(
	db: Db,
	userId: string,
	patch: PreferencesPatch,
	now = Date.now()
) {
	db.update(userPreferences)
		.set({ ...patch, updatedAt: now })
		.where(eq(userPreferences.userId, userId))
		.run();
	return getPreferences(db, userId);
}
