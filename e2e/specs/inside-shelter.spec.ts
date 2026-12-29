import { expect, type Locator, type Page, test } from '@playwright/test';

/** The antenna console of the first station, with its yard camera running or saying that it cannot */
const openMonitor = async (page: Page): Promise<Locator> => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  await page.goto('/campaigns/nats/scenarios/nats-sandbox');
  await page.locator('[data-asset-type="ground-station"]').first().click();
  await page.locator('.nav-link[data-tab-id^="acu-control"]').first().click();
  const monitor = page.getByRole('region', { name: 'Yard camera monitor' });
  await expect(monitor.locator('.cctv-message', { hasText: 'NO VIDEO' }).or(page.locator('.cctv.is-live .cctv-picture'))).toBeVisible({ timeout: 40000 });

  return monitor;
};

/** The button stays away where the browser has no hardware 3D, and in a copy of the game without the models */
const needRooms = async (page: Page, inside: Locator): Promise<void> => {
  const isLive = await page.locator('.cctv.is-live').isVisible();
  const rooms = await page.request.head('/cctv/vermont/indoor/rooms.json');
  const hasRooms = rooms.ok() && (rooms.headers()['content-type'] ?? '').includes('json');
  if (!isLive || !hasRooms) await expect(inside).toBeHidden();
  test.skip(!isLive || !hasRooms, 'no hardware 3D or no indoor models here');
};

test('goes inside the Vermont shelter, through its rooms, and out again', async ({ page }) => {
  test.setTimeout(120000);
  const monitor = await openMonitor(page);
  const inside = monitor.getByRole('button', { name: 'Inside' });
  await needRooms(page, inside);
  await inside.click();
  const closeUp = page.getByRole('dialog', { name: 'Yard camera monitor' });
  const spot = (name: string): Locator => closeUp.getByRole('button', { name, exact: true });
  await expect(spot('Operations room')).toHaveAttribute('aria-pressed', 'true', { timeout: 60000 });

  await spot('Window').click();
  await expect(spot('Window')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(spot('Wall screen')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(spot('Workstation')).toHaveAttribute('aria-pressed', 'true');
  await spot('Equipment room').click();
  await expect(spot('Equipment room')).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('Escape');
  await expect(closeUp).toBeHidden();
  await expect(page.locator('.cctv.is-inside')).toHaveCount(0);
  await expect(page.locator('.acu-camera-column .cctv.is-live')).toBeVisible();

  // The other stations have yard cameras only
  await page.locator('[data-asset-type="ground-station"]').nth(1).click();
  await page.locator('.nav-link[data-tab-id^="acu-control"]').first().click();
  await expect(monitor.locator('.cctv-osd-pointing')).toContainText('ME-02');
  await expect(monitor.locator('.cctv.is-live, .cctv-message').first()).toBeAttached();
  await expect(inside).toBeHidden();
});

test('shows the pointing and the time of the game on the screens and the clock inside', async ({ page }) => {
  test.setTimeout(180000);
  // The screens in the rooms are canvases that never join the page, so the test notes what is written on them
  await page.addInitScript(() => {
    const noted: string[] = [];
    (window as unknown as { __screens: string[] }).__screens = noted;
    const write = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (this: CanvasRenderingContext2D, ...args: Parameters<typeof write>) {
      if (!this.canvas.isConnected) noted.push(args[0]);
      write.apply(this, args);
    };
  });
  const monitor = await openMonitor(page);
  const inside = monitor.getByRole('button', { name: 'Inside' });
  await needRooms(page, inside);
  const written = (): Promise<string> => page.evaluate(() => (window as unknown as { __screens: string[] }).__screens.splice(0).join(''));
  const enterRack = async (): Promise<void> => {
    await inside.click();
    await expect(page.locator('.cctv.is-inside')).toBeVisible({ timeout: 60000 });
    await page.getByRole('dialog', { name: 'Yard camera monitor' }).getByRole('button', { name: 'Rack 1', exact: true }).click();
  };

  // The antenna controller in the rack, before and after the pointing is changed at the console
  await page.locator('[data-mode="manual"]').first().click();
  await enterRack();
  let screens = '';
  const pointing = async (): Promise<number> => {
    screens += await written();

    return Number([...screens.matchAll(/AZIM: *(\d+\.\d+)/gu)].at(-1)?.[1] ?? Number.NaN);
  };
  await expect.poll(pointing, { timeout: 20000 }).toBeGreaterThan(0);
  const before = await pointing();
  await page.keyboard.press('Escape');
  await page.locator('.fine-adjust-control').first().getByTitle('+1°').click();
  await page.locator('[id$="apply-changes-btn"]').first().click();
  await enterRack();
  await expect.poll(async () => (await pointing()) - before, { timeout: 30000 }).toBeCloseTo(1, 1);

  // The wall clock hangs beside the window. Its second hand steps, so the same piece of wall changes.
  await page.getByRole('dialog', { name: 'Yard camera monitor' }).getByRole('button', { name: 'Window', exact: true }).click();
  await page.waitForTimeout(3000);
  const time = await page.locator('.cctv-osd-time').textContent();
  const picture = await page.locator('.cctv-picture').boundingBox();
  if (!picture) throw new Error('the monitor has no picture');
  const clip = { x: picture.x + picture.width * 0.02, y: picture.y + picture.height * 0.1, width: picture.width * 0.06, height: picture.height * 0.18 };
  const early = await page.screenshot({ clip });
  await expect.poll(() => page.locator('.cctv-osd-time').textContent()).not.toBe(time);
  await page.waitForTimeout(3000);
  expect((await page.screenshot({ clip })).equals(early)).toBe(false);
});

test('comes back inside after the browser has lost the picture', async ({ page }) => {
  test.setTimeout(180000);
  const monitor = await openMonitor(page);
  const inside = monitor.getByRole('button', { name: 'Inside' });
  await needRooms(page, inside);
  await inside.click();
  await expect(page.locator('.cctv.is-inside')).toBeVisible({ timeout: 60000 });
  await page.evaluate(() => {
    const picture = document.querySelector<HTMLCanvasElement>('.cctv-picture');
    const graphics = picture?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    graphics?.loseContext();
    setTimeout(() => graphics?.restoreContext(), 1500);
  });
  await expect(page.locator('.cctv-message', { hasText: 'NO VIDEO' })).toBeVisible();
  await expect(page.locator('.cctv.is-live.is-inside')).toBeVisible({ timeout: 60000 });
});

test('keeps the yard cameras when the rooms cannot be loaded', async ({ page }) => {
  test.setTimeout(120000);
  await page.route('**/vermont/indoor/**/*.glb', (route) => route.abort());
  const monitor = await openMonitor(page);
  const inside = monitor.getByRole('button', { name: 'Inside' });
  await needRooms(page, inside);
  await inside.click();
  await expect(page.getByText('The rooms cannot be shown. The yard cameras still work.')).toBeVisible({ timeout: 60000 });
  await page.keyboard.press('2');
  await expect(page.locator('.cctv-osd-camera')).toContainText('PEDESTAL');
});

test('offers no way inside without the indoor models', async ({ page }) => {
  await page.route('**/vermont/indoor/rooms.json', (route) => route.fulfill({ status: 404 }));
  const monitor = await openMonitor(page);
  await expect(monitor.getByRole('button', { name: 'Inside' })).toBeHidden();
  await expect(monitor.getByRole('button', { name: 'Close-ups' })).toBeVisible();
});
