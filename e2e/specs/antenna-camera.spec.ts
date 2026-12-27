import { expect, test } from '@playwright/test';

test('the yard camera sits on the Vermont antenna console and comes up fullscreen', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  await page.goto('/campaigns/nats/scenarios/nats-sandbox');
  const stations = page.locator('[data-asset-type="ground-station"]');
  const acuTab = page.locator('.nav-link[data-tab-id^="acu-control"]').first();
  await stations.first().click();
  await acuTab.click();

  const monitor = page.getByRole('region', { name: 'Yard camera monitor' });
  await expect(monitor).toBeVisible();
  // A picture where the browser has hardware 3D, and a plain statement where it has not
  await expect(monitor.locator('.cctv-message', { hasText: 'NO VIDEO' }).or(page.locator('.cctv.is-live .cctv-picture'))).toBeVisible({ timeout: 40000 });
  await expect(monitor).toContainText(/AZ \d{3}\.\d {2}EL \d{2}\.\d/u);

  await monitor.getByRole('button', { name: 'Look closer at the yard camera' }).click();
  const closeUp = page.getByRole('dialog', { name: 'Yard camera monitor' });
  await expect(closeUp).toBeVisible();
  await page.keyboard.press('3');
  await expect(closeUp).toContainText('YARD SW');
  await page.keyboard.press('Escape');
  await expect(closeUp).toBeHidden();
  await expect(page.locator('.acu-camera-column .cctv')).toBeVisible();

  await monitor.getByRole('button', { name: 'Close-ups' }).click();
  await expect(closeUp.getByRole('heading', { name: 'Foundation and anchor bolts' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(closeUp.getByRole('heading', { name: 'Azimuth drive' })).toBeVisible();
  await closeUp.getByRole('button', { name: /^All parts/u }).click();
  await closeUp.getByRole('button', { name: 'Orthomode transducer and LNB' }).click();
  await expect(closeUp.getByRole('heading', { name: 'Orthomode transducer and LNB' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(closeUp).toBeHidden();
  await expect(page.locator('.part-tour')).toBeHidden();

  await stations.nth(1).click();
  await acuTab.click();
  await expect(page.locator('.cctv')).toHaveCount(1);
  await expect(monitor.locator('.cctv-osd-pointing')).toContainText('ME-02');
});

test('the Galway tracker has a yard camera of its own', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  await page.goto('/campaigns/nats-eu/scenarios/nats-eu-sandbox');
  await page.locator('[data-asset-type="ground-station"]').first().click();
  await page.locator('.nav-link[data-tab-id^="acu-control"]').first().click();

  const monitor = page.getByRole('region', { name: 'Yard camera monitor' });
  await expect(monitor.locator('.cctv-osd-pointing')).toContainText('GW-01');
  await expect(monitor.locator('.cctv-message', { hasText: 'NO VIDEO' }).or(page.locator('.cctv.is-live .cctv-picture'))).toBeVisible({ timeout: 40000 });
  await expect(monitor.getByRole('button', { name: 'Tracker' })).toBeVisible();
});
