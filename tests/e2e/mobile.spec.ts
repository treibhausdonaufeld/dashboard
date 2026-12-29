import { expect, test } from '@playwright/test';

test('mobile: drawer navigation and one-column widgets', async ({ page }) => {
	await page.goto(`/auth/dev-login?user=mobile${Date.now()}`);
	await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toBeVisible();
	const boxes = await page
		.locator('.grid-stack-item')
		.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
	const viewport = page.viewportSize()!.width;
	for (const width of boxes) expect(width).toBeGreaterThan(viewport * 0.85);
	await page.getByRole('button', { name: 'Navigation öffnen' }).click();
	await expect(
		page.getByRole('dialog', { name: 'Navigation' }).getByRole('link', { name: /Nextcloud/ })
	).toBeVisible();
	await page.getByRole('button', { name: 'Navigation schließen' }).click();
	await expect(page.getByRole('dialog', { name: 'Navigation' })).toBeHidden();
});

test('mobile: install note is dismissed for good', async ({ page }) => {
	await page.goto(`/auth/dev-login?user=install${Date.now()}`);
	const note = page.getByRole('region', { name: 'Dashboard als App installieren' });
	await expect(note).toBeVisible();
	const saved = page.waitForResponse('**/api/v1/me/preferences');
	await note.getByRole('button', { name: 'Hinweis nicht mehr anzeigen' }).click();
	await expect(note).toBeHidden();
	expect((await saved).ok()).toBe(true);

	// Stored with the account, not in the browser.
	await page.evaluate(() => localStorage.clear());
	await page.reload();
	await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toBeVisible();
	// Opening the drawer only works after hydration, when the note would have appeared.
	await expect(async () => {
		await page.getByRole('button', { name: 'Navigation öffnen' }).click({ timeout: 500 });
		await expect(page.getByRole('dialog', { name: 'Navigation' })).toBeVisible({ timeout: 500 });
	}).toPass();
	await page.getByRole('button', { name: 'Navigation schließen' }).click();
	await expect(note).toBeHidden();
});

test('mobile: install note offers the browser install dialog when available', async ({ page }) => {
	await page.goto(`/auth/dev-login?user=prompt${Date.now()}`);
	const note = page.getByRole('region', { name: 'Dashboard als App installieren' });
	await expect(note).toBeVisible();
	await page.evaluate(() => {
		const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
			prompt: async () => {
				window.dispatchEvent(new Event('appinstalled'));
			}
		});
		window.dispatchEvent(event);
	});
	await note.getByRole('button', { name: 'Installieren' }).click();
	await expect(note).toBeHidden();
});
