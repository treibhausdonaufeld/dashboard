import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

let counter = 0;
async function login(page: Page, groups = 'Mitglieder') {
	const user = `e2e${Date.now()}${counter++}`;
	await page.goto(`/auth/dev-login?user=${user}&groups=${groups}`);
	await expect(page.getByRole('heading', { name: 'Treibhaus Dashboard', level: 1 })).toBeVisible();
	return user;
}

async function openUserMenu(page: Page) {
	const menu = page.locator('details.user-menu');
	if (!(await menu.evaluate((el: HTMLDetailsElement) => el.open)))
		await page.getByLabel(/Benutzermenü/).click();
}

async function switchTo(page: Page, name: 'Standard' | 'Mein Dashboard') {
	await openUserMenu(page);
	await page.getByRole('radio', { name: new RegExp(`^${name}`) }).check();
	const heading = name === 'Standard' ? 'Treibhaus Dashboard' : name;
	await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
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
	await switchTo(page, 'Mein Dashboard');
	await page.getByRole('button', { name: 'Dashboard bearbeiten' }).click();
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

test('members can view but not change the shared dashboard', async ({ page }) => {
	await login(page);
	await openUserMenu(page);
	await expect(page.getByRole('radio', { name: /^Standard/ })).toBeChecked();
	await expect(page.getByRole('button', { name: /bearbeiten/ })).toHaveCount(0);
	await expect(page.getByRole('button', { name: 'Neueste Beschlüsse einstellen' })).toHaveCount(0);
	const statuses = await page.evaluate(async () => {
		const { csrfToken, dashboard } = await (await fetch('/api/v1/bootstrap')).json();
		const widget = `/api/v1/widgets/${dashboard.widgets[0].id}`;
		const base = `/api/v1/dashboards/${dashboard.id}`;
		const calls: [string, string, unknown][] = [
			['PATCH', base, { name: 'x' }],
			['PUT', `${base}/layout`, { revision: dashboard.revision, changes: [] }],
			['POST', `${base}/reset-layout`, {}],
			['POST', `${base}/widgets`, { type: 'bot-decisions' }],
			['PATCH', widget, { title: 'x' }],
			['DELETE', widget, {}]
		];
		const result: number[] = [];
		for (const [method, url, body] of calls) {
			const response = await fetch(url, {
				method,
				headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
				body: JSON.stringify(body)
			});
			result.push(response.status);
		}
		return result;
	});
	expect(statuses).toEqual([403, 403, 403, 403, 403, 403]);
});

test('admins edit the shared dashboard for everyone; members can opt out', async ({
	page,
	browser
}) => {
	await login(page, 'admin');
	await openUserMenu(page);
	await page.getByRole('button', { name: 'Standard bearbeiten' }).click();
	await expect(page.getByText('Änderungen gelten sofort für alle.')).toBeVisible();
	await page
		.getByRole('region', { name: 'Neueste Beschlüsse' })
		.getByRole('button', { name: 'Neueste Beschlüsse einstellen' })
		.click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Titel').fill('Beschlüsse für alle');
	await dialog.getByRole('button', { name: 'Speichern' }).click();
	const renamed = page.getByRole('region', { name: 'Beschlüsse für alle' });
	await expect(renamed).toBeVisible();

	const context = await browser.newContext();
	try {
		const member = await context.newPage();
		await login(member);
		const seen = member.getByRole('region', { name: 'Beschlüsse für alle' });
		await expect(seen).toContainText('Photovoltaik auf dem Dach');
		// The personal dashboard starts as a copy and is independent from then on.
		await switchTo(member, 'Mein Dashboard');
		await member.getByRole('button', { name: 'Dashboard bearbeiten' }).click();
		await seen.getByRole('button', { name: 'Beschlüsse für alle entfernen' }).click();
		await expect(seen).toHaveCount(0);
		await member.getByRole('button', { name: 'Fertig' }).click();
		await member.reload();
		await expect(member.getByRole('heading', { name: 'Mein Dashboard', level: 1 })).toBeVisible();
		await expect(member.getByRole('region', { name: 'Neueste Protokolle' })).toBeVisible();
		await expect(seen).toHaveCount(0);
		await switchTo(member, 'Standard');
		await expect(seen).toBeVisible();
	} finally {
		await context.close();
		// Other tests share this server and expect the original title.
		await renamed.getByRole('button', { name: 'Beschlüsse für alle einstellen' }).click();
		await dialog.getByLabel('Titel').fill('Neueste Beschlüsse');
		await dialog.getByRole('button', { name: 'Speichern' }).click();
		await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toBeVisible();
	}
});

test('a failed switch keeps the current dashboard selected', async ({ page }) => {
	await login(page);
	await page.route('**/api/v1/me/preferences', (route) => route.abort());
	await openUserMenu(page);
	await page.getByRole('radio', { name: /^Mein Dashboard/ }).click();
	await expect(page.getByText('Wechsel fehlgeschlagen')).toBeVisible();
	await expect(page.getByRole('radio', { name: /^Standard/ })).toBeChecked();
});

test('tools can be hidden and group-restricted tools stay hidden', async ({ page }) => {
	await login(page);
	const nav = page.getByRole('navigation', { name: /Werkzeuge/ });
	await expect(nav.getByRole('link', { name: /Vikunja/ })).toHaveCount(0);
	await expect(nav.getByRole('link', { name: /Protokolle/ })).toBeVisible();
	// Available, but not selected by default.
	await expect(nav.getByRole('link', { name: /Bank/ })).toHaveCount(0);
	await expect(nav.getByRole('link', { name: /Foodsoft/ })).toBeVisible();
	await page.getByRole('button', { name: 'Werkzeuge anpassen' }).click();
	const dialog = page.getByRole('dialog', { name: 'Werkzeuge anpassen' });
	await expect(dialog.getByRole('checkbox', { name: 'Bank' })).not.toBeChecked();
	await dialog.getByRole('checkbox', { name: 'Foodsoft' }).uncheck();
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
	await openUserMenu(page);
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

test('the mail widget and Webmail only exist for members of the mail group', async ({ page }) => {
	const webmail = page.getByRole('link', { name: /Webmail/ });
	const mail = page.getByRole('region', { name: 'Neueste E-Mails' });
	const option = page
		.getByRole('dialog', { name: 'Widget hinzufügen' })
		.getByRole('button', { name: /E-Mails/ });
	const openAddDialog = async () => {
		await switchTo(page, 'Mein Dashboard');
		await page.getByRole('button', { name: 'Dashboard bearbeiten' }).click();
		await page.getByRole('button', { name: 'Widget hinzufügen' }).first().click();
		await expect(page.getByRole('dialog', { name: 'Widget hinzufügen' })).toBeVisible();
	};

	await login(page, 'Mitglieder,Mail');
	await expect(mail).toBeVisible();
	await expect(webmail).toBeVisible();
	const id = await page.evaluate(async () => {
		const { dashboard } = await (await fetch('/api/v1/bootstrap')).json();
		return dashboard.widgets.find((w: { type: string }) => w.type === 'nextcloud-mail').id;
	});
	await openAddDialog();
	await expect(option).toBeVisible();

	await login(page, 'Mitglieder');
	await expect(page.getByRole('region', { name: 'Neueste Beschlüsse' })).toBeVisible();
	await expect(mail).toHaveCount(0);
	await expect(webmail).toHaveCount(0);
	const result = await page.evaluate(async (widgetId) => {
		const { csrfToken, dashboard, widgetCatalog } = await (await fetch('/api/v1/bootstrap')).json();
		const types = [...dashboard.widgets, ...widgetCatalog].map((w: { type: string }) => w.type);
		const status = async (url: string, init?: RequestInit) => (await fetch(url, init)).status;
		return {
			listed: types.includes('nextcloud-mail'),
			data: await status(`/api/v1/widgets/${widgetId}/data`),
			options: await status(`/api/v1/widgets/${widgetId}/options?kind=accounts`),
			add: await status(`/api/v1/dashboards/${dashboard.id}/widgets`, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
				body: '{"type":"nextcloud-mail"}'
			})
		};
	}, id);
	expect(result).toEqual({ listed: false, data: 404, options: 404, add: 403 });
	await openAddDialog();
	await expect(option).toHaveCount(0);
});

test('matrix widgets show the newest message of the channel chosen for each', async ({ page }) => {
	await login(page);
	const main = page.getByRole('region', { name: 'Wichtigstes', exact: true });
	await expect(main).toContainText('Am Samstag um 10 Uhr ist Hausputz.');
	await expect(main.getByRole('listitem')).toHaveCount(1);

	await switchTo(page, 'Mein Dashboard');
	await page.getByRole('button', { name: 'Dashboard bearbeiten' }).click();
	await page.getByRole('button', { name: 'Widget hinzufügen' }).first().click();
	await page
		.getByRole('dialog', { name: 'Widget hinzufügen' })
		.getByRole('button', { name: /^Matrix-Kanal/ })
		.click();
	await expect(main).toHaveCount(2);
	await main.nth(1).getByRole('button', { name: 'Wichtigstes einstellen' }).click();
	const dialog = page.getByRole('dialog');
	const title = dialog.getByLabel('Titel');
	const channel = dialog.getByLabel('Kanal');
	// The title follows the channel until it is changed by hand.
	await channel.selectOption('Garten');
	await expect(title).toHaveValue('Garten');
	await channel.selectOption('Wichtigstes');
	await expect(title).toHaveValue('Wichtigstes');
	await title.fill('Neues vom Beet');
	await channel.selectOption('Garten');
	await expect(title).toHaveValue('Neues vom Beet');
	await dialog.getByRole('button', { name: 'Speichern' }).click();

	await page.getByRole('button', { name: 'Fertig' }).click();
	await page.reload();
	await expect(page.getByRole('region', { name: 'Neues vom Beet' })).toContainText(
		'Die Hochbeete sind frei.'
	);
	await expect(main).toContainText('Hausputz');
});
