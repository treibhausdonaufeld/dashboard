import { describe, expect, it } from 'vitest';
import { matchCollection } from '#lib/widgets/collections.ts';

const cal = (user: string, uri: string) => ({ id: `/remote.php/dav/calendars/${user}/${uri}/` });

describe('matching a collection chosen by another user', () => {
	const bens = [cal('ben', 'personal'), cal('ben', 'team_shared_by_anna'), cal('ben', 'team')];

	it('finds the share of the chooser’s own calendar', () => {
		expect(matchCollection(bens, cal('anna', 'team').id)).toBe(bens[1]);
	});
	it('finds a calendar shared with both by a third user', () => {
		expect(matchCollection(bens, cal('clara', 'team_shared_by_anna').id)).toBe(bens[1]);
	});
	it('finds the user’s own calendar when it was shared with the chooser', () => {
		expect(matchCollection(bens, cal('anna', 'team_shared_by_ben').id)).toBe(bens[2]);
	});
	it('maps calendars everyone has to the user’s own', () => {
		expect(matchCollection(bens, cal('anna', 'personal').id)).toBe(bens[0]);
	});
	it('prefers exact ids and returns nothing for inaccessible calendars', () => {
		expect(matchCollection(bens, bens[2]!.id)).toBe(bens[2]);
		expect(matchCollection(bens, cal('anna', 'secret').id)).toBeUndefined();
		expect(matchCollection([{ id: '1' }], '2')).toBeUndefined();
	});
});
