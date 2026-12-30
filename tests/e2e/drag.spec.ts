import { expect, test, type Page } from '@playwright/test';

let counter = 0;

async function startEditing(page: Page) {
	const button = page.getByRole('button', { name: 'Dashboard bearbeiten' });
	if (!(await button.isVisible())) await page.getByLabel(/Benutzermenü/).click();
	await button.click();
	await expect(page.locator('.widget.editing').first()).toBeVisible();
	await expect(page.locator('.widget[aria-busy="true"]')).toHaveCount(0);
}

/** Opens the personal dashboard in edit mode. */
async function edit(page: Page) {
	await page.goto(`/auth/dev-login?user=drag${Date.now()}${counter++}&groups=Mitglieder,Mail`);
	await page.getByLabel(/Benutzermenü/).click();
	await page.getByRole('radio', { name: /^Mein Dashboard/ }).check();
	await expect(page.getByRole('heading', { name: 'Mein Dashboard', level: 1 })).toBeVisible();
	await startEditing(page);
}

const grip = (page: Page, title: string) =>
	page.getByRole('button', { name: new RegExp(`^${title} verschieben`) });

async function center(page: Page, title: string) {
	const box = (await grip(page, title).boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const position = (page: Page, title: string) =>
	page
		.locator('.grid-stack-item', { has: page.getByRole('region', { name: title }) })
		.evaluate((el) => `${el.getAttribute('gs-x') ?? 0},${el.getAttribute('gs-y') ?? 0}`);

type Point = { x: number; y: number };

async function dragOnto(page: Page, title: string, target: string, isMobile: boolean) {
	await grip(page, title).evaluate((el) =>
		el.scrollIntoView({ block: 'center', behavior: 'instant' })
	);
	const from = await center(page, title);
	const to = await center(page, target);
	await drag(page, from, { x: to.x, y: to.y + 40 }, isMobile);
}

async function drag(page: Page, from: Point, to: Point, isMobile: boolean) {
	const steps = 15;
	const at = (i: number) => ({
		x: from.x + ((to.x - from.x) * i) / steps,
		y: from.y + ((to.y - from.y) * i) / steps
	});
	if (isMobile) {
		const cdp = await page.context().newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: object[]) =>
			cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points as never });
		await touch('touchStart', [from]);
		for (let i = 1; i <= steps; i++) {
			await touch('touchMove', [at(i)]);
			await page.waitForTimeout(16);
		}
		await touch('touchEnd', []);
	} else {
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		for (let i = 1; i <= steps; i++) await page.mouse.move(at(i).x, at(i).y);
		await page.mouse.up();
	}
}

test('widgets can be dragged by their grip and stay there', async ({ page, isMobile }) => {
	await edit(page);
	const title = 'Nächste Termine';
	const target = isMobile ? 'Neueste E-Mails' : 'Neueste Beschlüsse';
	const before = await position(page, title);
	const saved = page.waitForResponse((r) => r.url().endsWith('/layout') && r.ok());
	await dragOnto(page, title, target, isMobile);
	await expect.poll(() => position(page, title)).not.toBe(before);
	await saved;
	const after = await position(page, title);

	// The grips are recreated each time edit mode starts.
	await page.getByRole('button', { name: 'Fertig' }).click();
	await expect(grip(page, title)).toHaveCount(0);
	await page.reload();
	await expect.poll(() => position(page, title)).toBe(after);
	await startEditing(page);
	await page.getByRole('button', { name: 'Fertig' }).click();
	await startEditing(page);
	await dragOnto(page, 'Neueste E-Mails', title, isMobile);
	await expect.poll(() => position(page, title)).not.toBe(after);
});

test('added widgets can be dragged and resized', async ({ page, isMobile }) => {
	await edit(page);
	await page.getByRole('button', { name: 'Widget hinzufügen' }).first().click();
	const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.ok());
	await page
		.getByRole('dialog', { name: 'Widget hinzufügen' })
		.getByRole('button', { name: /^Protokolle/ })
		.click();
	const id = (await (await response).json()).widget.id as string;
	const item = page.locator(`.grid-stack-item[gs-id="${id}"]`);
	await expect(item).toBeVisible();
	const read = (name: string) => item.evaluate((el, n) => Number(el.getAttribute(n) ?? 0), name);
	const point = async (selector: string) => {
		if (!isMobile) await item.hover(); // The resize corner only shows on hover.
		const part = item.locator(selector);
		// Adding a widget scrolls to it smoothly and GridStack animates items into
		// place: wait until the part is on screen and no longer moves.
		let box = { x: 0, y: 0, width: 0, height: 0 };
		await expect(async () => {
			await part.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
			const first = await part.boundingBox();
			await page.waitForTimeout(200);
			box = (await part.boundingBox())!;
			expect(box).toEqual(first);
			await expect(part).toBeInViewport({ timeout: 100 });
		}).toPass();
		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};

	const height = await read('gs-h');
	const corner = await point('.ui-resizable-se');
	await drag(page, corner, { x: corner.x, y: corner.y - 150 }, isMobile);
	await expect.poll(() => read('gs-h')).toBeLessThan(height);

	const row = await read('gs-y');
	const handle = await point('.handle');
	await drag(page, handle, { x: handle.x, y: handle.y - 300 }, isMobile);
	await expect.poll(() => read('gs-y')).toBeLessThan(row);
});

test('small screens show the widgets in the order of the big screen', async ({
	page,
	isMobile
}) => {
	test.skip(isMobile, 'starts on a big screen');
	/** Titles as they appear on a one-column screen. */
	const titles = () =>
		page.locator('.grid-stack-item').evaluateAll((els) =>
			els
				.map((el) => ({
					title: el.querySelector('h2')!.textContent,
					top: el.getBoundingClientRect().top
				}))
				.sort((a, b) => a.top - b.top)
				.map((i) => i.title)
		);
	const phone = { width: 412, height: 839 };
	const before = [
		'Nächste Termine',
		'Meine offenen Meldungen',
		'Neueste Beschlüsse',
		'Neueste E-Mails',
		'Offene Umfragen',
		'Neueste Protokolle',
		'Geburtstage',
		'Wichtigstes'
	];
	// Rows on the big screen after the drag, each from left to right.
	const after = [
		...['Neueste Beschlüsse', 'Nächste Termine', 'Neueste Protokolle'],
		...['Neueste E-Mails', 'Meine offenen Meldungen'],
		...['Geburtstage', 'Offene Umfragen', 'Wichtigstes']
	];

	await edit(page);
	const desktop = page.viewportSize()!;
	await page.setViewportSize(phone);
	await expect.poll(titles).toEqual(before);
	await page.setViewportSize(desktop);
	await expect.poll(() => position(page, 'Neueste Beschlüsse')).toBe('8,0');
	await page.waitForTimeout(400); // GridStack animates items into place.

	// Drag the top right widget to the top left; the others move over.
	const saved = page.waitForResponse((r) => r.url().endsWith('/layout') && r.ok());
	const from = await center(page, 'Neueste Beschlüsse');
	const to = await center(page, 'Nächste Termine');
	await drag(page, from, to, false);
	await saved;
	await expect.poll(() => position(page, 'Neueste Beschlüsse')).toBe('0,0');
	await expect.poll(() => position(page, 'Nächste Termine')).toBe('4,0');
	await expect.poll(() => position(page, 'Neueste Protokolle')).toBe('8,0');
	await expect.poll(() => position(page, 'Neueste E-Mails')).toBe('0,6');
	await expect.poll(() => position(page, 'Meine offenen Meldungen')).toBe('4,6');
	await expect.poll(() => position(page, 'Geburtstage')).toBe('0,12');

	await page.setViewportSize(phone);
	await expect.poll(titles).toEqual(after);
	await page.reload();
	await expect.poll(titles).toEqual(after);
});
