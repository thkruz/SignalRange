import { existsSync, mkdirSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { installAudioTap } from '../utils/audio-tap';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';
import { nextPaint } from '../utils/test-clock';

/**
 * Riley's Backyard: the bench's laptop shows the SDR program's trace and meter while the receiver runs, so a change at
 * the bench is seen where it is made. The laptop reads "SignalBench not running" until the receiver runs, follows the meter of the
 * SDR program, falls when the jumper is pulled, and clicking the screen opens the SDR program.
 * SANDBOX_UX_SHOTS=<dir> saves screenshots (audit use).
 */
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const SHOTS = process.env.SANDBOX_UX_SHOTS;

test.use({ viewport: { width: 1366, height: 768 }, video: 'off', ...(SHOTS && existsSync(BRAVE) ? { launchOptions: { executablePath: BRAVE } } : {}) });

const openTab = async (page: Page, id: string): Promise<void> => {
  await page.locator(`[data-tab-id="${id}"]`).first().dispatchEvent('click');
  await expect(page.locator(id === 'sdr-console' ? '[data-testid="ham-sdr-app"]' : '[data-testid="ham-bench-dev-laptop"]')).toBeVisible();
};

/** Put the close-up away so the whole bench shows (a part stays selected after it was looked at) */
const backToBench = async (page: Page): Promise<void> => {
  const close = page.getByTestId('ham-closeup-close');
  if (await close.isVisible()) await close.dispatchEvent('click');
  await expect(page.getByTestId('ham-station-side')).toBeHidden();
};

/** The laptop screen's meter as a number (dBFS), from its data attribute */
const benchLevel = async (page: Page): Promise<number | null> => {
  const v = await page.getByTestId('ham-bench-live-screen').getAttribute('data-level');

  return v === null ? null : Number(v);
};

test('the bench laptop shows the running SDR program, and clicking it opens the program', async ({ page }) => {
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
  const screen = page.getByTestId('ham-bench-live-screen');
  await expect(screen).toBeVisible();
  // Receiver not running yet (the sound card and the receiver wait for the learner): the screen says so
  const off = page.getByTestId('ham-bench-live-off');
  if ((await screen.getAttribute('data-live')) === 'off') await expect(off).toHaveText('SignalBench not running');

  await page.getByTestId('ham-bench-dev-laptop').dispatchEvent('dblclick');
  await page.getByTestId('ham-open-sdr').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-audio-state', 'playing', { timeout: 20000 });
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('99.1');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('aria-valuenow', '99.1');
  await expect(page.getByTestId('ham-sdr-sdr-level')).toContainText(/-?\d+(?:\.\d+)?\s*dBFS/u, { timeout: 20000 });

  await openTab(page, 'ham-station');
  await backToBench(page);
  await expect(screen).toHaveAttribute('data-live', 'on', { timeout: 10000 });
  await expect(page.getByTestId('ham-bench-live-freq')).toHaveText('99.100 MHz');
  await expect(page.getByTestId('ham-bench-live-meter')).toContainText('dBFS');
  await expect.poll(() => benchLevel(page), { timeout: 10000 }).not.toBeNull();
  const points = await page.getByTestId('ham-bench-live-trace').getAttribute('points');
  expect((points ?? '').split(' ').length, 'a trace is drawn').toBeGreaterThan(10);
  await shot('1-bench-live-readout');

  // It is the SDR program's own number: read the meter there
  const level = (await benchLevel(page)) as number;
  await openTab(page, 'sdr-console');
  const sdrText = (await page.getByTestId('ham-sdr-sdr-level').textContent()) ?? '';
  const sdrLevel = Number(/(-?\d+(?:\.\d+)?)\s*dBFS/u.exec(sdrText)?.[1]);
  expect(Math.abs(sdrLevel - level), `bench ${level} vs SDR ${sdrLevel}`).toBeLessThan(4);

  // Clicking the laptop screen at the bench opens the SDR program
  await openTab(page, 'ham-station');
  await backToBench(page);
  await screen.click();
  await expect(page.getByTestId('ham-sdr-app')).toBeVisible();
});
