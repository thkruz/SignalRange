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
  await expect(spot('Consoles')).toHaveAttribute('aria-pressed', 'true');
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
