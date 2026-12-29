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
		page
			.getByRole('dialog', { name: 'Navigation' })
			.getByRole('link', { name: /Nextcloud-Dateien/ })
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

test('mobile: swiping on a widget body scrolls the page', async ({ page }) => {
	await page.goto(`/auth/dev-login?user=swipe${Date.now()}`);
	await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toBeVisible();
	await expect(page.locator('.widget[aria-busy="true"]')).toHaveCount(0);
	const cdp = await page.context().newCDPSession(page);

	async function swipeUpOnEveryWidget() {
		const bodies = page.locator('.widget .content');
		// The last widgets sit at the page end, where there is nothing left to scroll.
		const count = (await bodies.count()) - 2;
		expect(count).toBeGreaterThan(0);
		for (let i = 0; i < count; i++) {
			const start = await bodies.nth(i).evaluate((el) => {
				el.scrollIntoView({ block: 'center', behavior: 'instant' });
				el.scrollTop = el.scrollHeight;
				const r = el.getBoundingClientRect();
				return { x: r.x + r.width / 2, y: r.y + r.height / 2, scrollY: window.scrollY };
			});
			const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
				cdp.send('Input.dispatchTouchEvent', {
					type,
					touchPoints: y === undefined ? [] : [{ x: start.x, y }]
				});
			await touch('touchStart', start.y);
			for (let step = 1; step <= 10; step++) {
				await touch('touchMove', start.y - step * 15);
				await page.waitForTimeout(16);
			}
			await touch('touchEnd');
			await expect
				.poll(() => page.evaluate(() => window.scrollY), { message: `widget ${i}` })
				.toBeGreaterThan(start.scrollY + 50);
		}
	}

	await swipeUpOnEveryWidget();
	await page.getByLabel(/Benutzermenü/).click();
	await page.getByRole('radio', { name: /^Mein Dashboard/ }).check();
	await expect(page.getByRole('heading', { name: 'Mein Dashboard', level: 1 })).toBeVisible();
	await page.getByRole('button', { name: 'Dashboard bearbeiten' }).click();
	await expect(page.locator('.widget.editing').first()).toBeVisible();
	await swipeUpOnEveryWidget();
});
