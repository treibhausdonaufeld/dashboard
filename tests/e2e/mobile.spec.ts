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
