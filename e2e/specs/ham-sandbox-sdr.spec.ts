import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';

/**
 * Riley's Backyard (ham-sdr-sandbox) is free play on the open receive bench with the newer SDR program:
 * no objectives checklist, a powered and connected bench, and the SDR program on the bench laptop.
 * SANDBOX_SDR_SHOTS=<dir> saves screenshots of the walk-through (audit use).
 */
const BRAVE = 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const SHOTS = process.env.SANDBOX_SDR_SHOTS;

test.use({ viewport: { width: 1366, height: 768 }, video: 'off', ...(SHOTS && existsSync(BRAVE) ? { launchOptions: { executablePath: BRAVE } } : {}) });

test('sandbox opens the newer SDR program on a ready bench', async ({ page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  const shot = async (name: string) => {
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
  };

  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
  // No mission: no objectives checklist, and the bench is what the player sees
  await expect(page.locator('html')).toHaveClass(/mc-minimal-hud/u);
  await expect(page.locator('#objectives-checklist, [data-testid="objectives-checklist"]')).toHaveCount(0);
  await expect(page.getByTestId('ham-bench-dev-laptop')).toBeVisible();
  await shot('1-bench');

  await page.getByTestId('ham-bench-dev-laptop').dispatchEvent('dblclick');
  await page.getByTestId('ham-open-sdr').click();
  const console = page.getByTestId('ham-sdr-console');
  await expect(console).toContainText('SkyWatcher SDR');
  const spectrum = page.getByTestId('ham-spectrum-sdr-canvas');
  await expect(spectrum).toHaveAttribute('aria-valuenow', '146.55');
  // The waterfall fills while the receiver runs
  await expect.poll(async () => Number(await spectrum.getAttribute('data-rows'))).toBeGreaterThan(20);
  await shot('2-sdr-program');

  // Tune
  await page.getByTestId('ham-sdr-sdr-freq-input').fill('146.52');
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(spectrum).toHaveAttribute('aria-valuenow', '146.52');
  // Change mode
  await page.getByTestId('ham-sdr-sdr-mode-AM').click();
  await expect(page.getByTestId('ham-sdr-sdr-mode-AM')).toHaveClass(/is-active/u);
  await shot('3-tuned');

  // Trace and waterfall controls, with Colour map and Pause inside the left column without scrolling
  const controls = page.getByTestId('ham-sdr-sdr-display-controls');
  await page.getByTestId('ham-sdr-sdr-trace-max').click();
  await expect(page.getByTestId('ham-sdr-sdr-trace-max')).toHaveAttribute('aria-pressed', 'true');
  await shot('4-max-hold');
  const map = page.getByTestId('ham-sdr-sdr-colour-map');
  const pause = page.getByTestId('ham-sdr-sdr-display-pause');
  for (const el of [map, pause]) {
    const box = await el.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(768);
    await expect(el).toBeInViewport({ ratio: 1 });
  }
  await expect(controls).toBeVisible();

  // Colour map recolours rows already drawn: the waterfall pixels change with no new rows needed (paused)
  await pause.click();
  const sample = async () => spectrum.evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  const before = await sample();
  await map.selectOption({ index: 2 });
  await expect.poll(sample).not.toBe(before);
  await shot('5-colour-map');
});
