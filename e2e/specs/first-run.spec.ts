import { expect, test } from '@playwright/test';

// A browser that a test drives is not offered the setup; the cookie asks for it
test.use({
  storageState: {
    cookies: [
      ...['sr-first-run=on'].map((c) => ({
        name: c.split('=')[0],
        value: c.split('=')[1],
        domain: '127.0.0.1',
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: false,
        sameSite: 'Lax' as const,
      })),
    ],
    origins: [],
  },
});

test('the first arrival in a room shows the setup, then the tour and the shortcut list', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/campaigns/nats/scenarios/nats-scenario1');
  const start = page.getByRole('button', { name: /^(Start|Begin|Continue)/u });
  const setup = page.locator('#game-menu');
  // The mission opening, when there is one, comes first
  for (let i = 0; i < 40 && !(await setup.isVisible()); i++) {
    if (await start.first().isVisible()) await start.first().click();
    await page.waitForTimeout(3000);
  }
  await expect(setup).toContainText('Set up your game');
  await page.screenshot({ path: 'test-results/first-run/setup.png' });
  await page.locator('#setting-colors').selectOption('safe');
  await expect(page.locator('html')).toHaveClass(/color-safe/u);
  await page.locator('[data-action="setup-done"]').click();
  // The tour waits for the first words of the mission
  const box = page.locator('.dialog-overlay.dialog-visible .dialog-box');
  for (let i = 0; i < 10 && !(await page.locator('.controls-tour').isVisible()); i++) {
    // A speech is put away by holding the mouse on it
    const at = await box.boundingBox({ timeout: 2000 }).catch(() => null);
    if (at) {
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(2200);
      await page.mouse.up();
    }
    await page.waitForTimeout(800);
  }
  await expect(page.locator('.controls-tour')).toBeVisible();
  await page.screenshot({ path: 'test-results/first-run/tour.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.locator('[data-tour="skip"]').click();
  await expect(page.locator('.controls-tour')).toHaveCount(0);
  await page.keyboard.press('Shift+?');
  await expect(setup).toContainText('Keyboard shortcuts');
  await page.screenshot({ path: 'test-results/first-run/shortcuts.png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  const triangle = await page.evaluate(() => {
    const row = document.createElement('div');
    row.id = 'lamp-sample';
    row.style.cssText = 'position:fixed;left:45%;top:45%;z-index:2147483000;display:flex;gap:2rem;padding:1.5rem;background:#10151a';
    row.innerHTML = ['success', 'warning', 'error', 'info', 'off'].map((s) => `<div class="card-alarm-led ${s}" style="width:24px;height:24px"></div>`).join('');
    document.body.append(row);

    return getComputedStyle(row.children[1]).clipPath;
  });
  expect(triangle).toContain('polygon');
  await page.screenshot({ path: 'test-results/first-run/room.png' });
});
