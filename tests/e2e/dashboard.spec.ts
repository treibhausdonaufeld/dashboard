import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

let counter = 0;
async function login(page: Page, groups = 'Mitglieder') {
	const user = `e2e${Date.now()}${counter++}`;
	await page.goto(`/auth/dev-login?user=${user}&groups=${groups}`);
	await expect(page.getByRole('heading', { name: 'Mein Dashboard', level: 1 })).toBeVisible();
	return user;
}

test('unauthenticated visitors are sent to login and APIs answer 401', async ({
	page,
	request
}) => {
	const response = await request.get('/api/v1/bootstrap');
	expect(response.status()).toBe(401);
	expect((await response.json()).error.code).toBe('UNAUTHENTICATED');
	await page.goto('/auth/logged-out');
	await expect(page.getByRole('link', { name: 'Wieder anmelden' })).toBeVisible();
});

test('first login shows the default widgets with bot data', async ({ page }) => {
	await login(page);
	await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toContainText(
		'Photovoltaik auf dem Dach'
	);
	await expect(page.getByRole('region', { name: 'Neueste Protokolle' })).toContainText(
		'Plenum Dezember'
	);
	// Unreachable sources degrade per widget instead of breaking the page.
	await expect(page.getByRole('region', { name: 'Nächste Termine' })).toBeVisible();
});

test('mutations without the CSRF header are rejected', async ({ page }) => {
	await login(page);
	const status = await page.evaluate(async () => {
		const r = await fetch('/api/v1/me/preferences', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: '{"theme":"dark"}'
		});
		return r.status;
	});
	expect(status).toBe(403);
});

test('add, configure, remove and undo a widget; layout survives reload', async ({ page }) => {
	await login(page);
	await page.getByRole('button', { name: 'Bearbeiten' }).click();
	await page.getByRole('button', { name: 'Widget hinzufügen' }).first().click();
	await page
		.getByRole('dialog', { name: 'Widget hinzufügen' })
		.getByRole('button', { name: /^Protokolle/ })
		.click();
	const regions = page.getByRole('region', { name: 'Neueste Protokolle' });
	await expect(regions).toHaveCount(2);

	const added = regions.nth(1);
	await added.getByRole('button', { name: 'Neueste Protokolle einstellen' }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Titel').fill('Plenumsprotokolle');
	await dialog.getByLabel('Anzahl Einträge').fill('1');
	await dialog.getByRole('button', { name: 'Speichern' }).click();
	const renamed = page.getByRole('region', { name: 'Plenumsprotokolle' });
	await expect(renamed).toBeVisible();

	// Keyboard move: arrow right on the drag handle.
	await renamed.getByRole('button', { name: /Plenumsprotokolle verschieben/ }).press('ArrowRight');
	await expect(page.getByText('Gespeichert', { exact: true })).toBeVisible();

	await renamed.getByRole('button', { name: 'Plenumsprotokolle entfernen' }).click();
	await expect(renamed).toHaveCount(0);
	await page.getByRole('button', { name: 'Rückgängig' }).click();
	await expect(page.getByRole('region', { name: 'Plenumsprotokolle' })).toBeVisible();

	await page.getByRole('button', { name: 'Fertig' }).click();
	await page.reload();
	await expect(page.getByRole('region', { name: 'Plenumsprotokolle' })).toBeVisible();
	await expect(
		page.getByRole('region', { name: 'Plenumsprotokolle' }).getByRole('listitem')
	).toHaveCount(1);
});

test('tools can be hidden and group-restricted tools stay hidden', async ({ page }) => {
	await login(page);
	const nav = page.getByRole('navigation', { name: /Werkzeuge/ });
	await expect(nav.getByRole('link', { name: /Vikunja/ })).toHaveCount(0);
	await expect(nav.getByRole('link', { name: /Bank/ })).toBeVisible();
	await expect(nav.getByRole('link', { name: /Foodsoft/ })).toBeVisible();
	await page.getByRole('button', { name: 'Werkzeuge anpassen' }).click();
	await page
		.getByRole('dialog', { name: 'Werkzeuge anpassen' })
		.getByRole('checkbox', { name: 'Foodsoft' })
		.uncheck();
	await page.keyboard.press('Escape');
	await expect(nav.getByRole('link', { name: /Foodsoft/ })).toHaveCount(0);
	await page.reload();
	await expect(nav.getByRole('link', { name: /Foodsoft/ })).toHaveCount(0);
});

test('theme preference persists', async ({ page }) => {
	await login(page);
	await page.getByRole('button', { name: /Farbschema: Wie System/ }).click();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
	await page.waitForTimeout(300);
	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('dashboard has no serious accessibility violations', async ({ page }) => {
	await login(page);
	await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toContainText(
		'Photovoltaik'
	);
	const results = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
		.analyze();
	const serious = results.violations.filter(
		(v) => v.impact === 'serious' || v.impact === 'critical'
	);
	expect(
		serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
	).toEqual([]);
});

test('locale and timezone can be changed from the user menu', async ({ page }) => {
	await login(page);
	await page.getByLabel(/Benutzermenü/).click();
	await page.getByLabel('Zeitzone').selectOption('UTC');
	await expect(page.getByText('Regionale Einstellungen gespeichert')).toBeAttached();
	await page.reload();
	await page.getByLabel(/Benutzermenü/).click();
	await expect(page.getByLabel('Zeitzone')).toHaveValue('UTC');
});
