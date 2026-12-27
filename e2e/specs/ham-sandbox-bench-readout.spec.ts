import { existsSync, mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { installAudioTap } from '../utils/audio-tap';
import { benchReady, pointOn, still } from '../utils/bench3d-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';
import { nextPaint } from '../utils/test-clock';

/**
 * Riley's Backyard: clicking the laptop on the 3D bench opens the SDR program, before the receiver runs and again after
 * it is running. The 3D laptop's screen is a painted picture, so there is no readout to read off it here.
 * SANDBOX_UX_SHOTS=<dir> saves screenshots (audit use).
 */
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const SHOTS = process.env.SANDBOX_UX_SHOTS;

test.use({ viewport: { width: 1366, height: 768 }, video: 'off', ...(SHOTS && existsSync(BRAVE) ? { launchOptions: { executablePath: BRAVE } } : {}) });

const openTab = async (page: Page, id: string): Promise<void> => {
  await page.locator(`[data-tab-id="${id}"]`).first().dispatchEvent('click');
  await expect(page.locator(id === 'sdr-console' ? '[data-testid="ham-sdr-app"]' : '[data-testid="ham-bench-dev-laptop"]')).toBeVisible();
};

test('clicking the laptop on the bench opens the SDR program', async ({ page }) => {
  test.setTimeout(150000);
  await page.addInitScript(installAudioTap);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  const shot = async (name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await nextPaint(page);
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };
  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
  await benchReady(page);
  const laptop = await pointOn(page, 'ham-bench-dev-laptop');
  await page.mouse.click(laptop.x, laptop.y);
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await shot('1-sdr-from-the-bench');

  await openTab(page, 'ham-station');
  await still(page);
  const again = await pointOn(page, 'ham-bench-dev-laptop');
  await page.mouse.click(again.x, again.y);
  await expect(page.getByTestId('ham-sdr-app')).toBeVisible();
});
