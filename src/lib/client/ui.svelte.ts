/** Ephemeral UI state shared between the shell and the dashboard page. */
export const ui = $state({
	editing: false,
	refreshTick: 0,
	saveState: 'idle' as 'idle' | 'saving' | 'saved' | 'error' | 'conflict',
	announcement: '',
	busy: false // unsaved layout/config operation in progress (blocks SW update reloads)
});

export function announce(message: string): void {
	ui.announcement = '';
	queueMicrotask(() => (ui.announcement = message));
}
