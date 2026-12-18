import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { audioTapState, installAudioTap, measureWorkletOutput } from '../utils/audio-tap';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';

/**
 * Riley's Backyard (ham-sdr-sandbox) receiver audio. The sandbox plays the open-bench bulletin through the same
 * StationSdrAudioPort as the experiment, so on the station frequency, after a user gesture (Start audio), the AudioContext runs,
 * the worklet is instantiated and its measured output carries speech energy; volume 0 measures as silence; leaving the
 * scenario closes the audio context. Audio is verified by level probe, not by ear.
 */
test.use({ viewport: { width: 1366, height: 768 }, video: 'off' });

const sdr = (page: Page, id: string) => page.getByTestId(`ham-sdr-sdr-${id}`);

test('sandbox receiver plays the bulletin on the station and stops when the scenario is left', async ({ page }) => {
  test.setTimeout(150000);
  await page.addInitScript(installAudioTap);
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);
  await page.getByTestId('ham-bench-dev-laptop').dispatchEvent('dblclick');
  await page.getByTestId('ham-open-sdr').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('aria-valuenow', '146.55');

  // Autoplay rule: no receiver audio (worklet) exists before the gesture; the app's own sound context is not the receiver
  const before = await audioTapState(page);
  expect(before.workletNodes).toBe(0);
  await sdr(page, 'audio-start').click();
  await expect(page.locator('.sdr-audio-note')).toHaveText('Audio on.', { timeout: 30000 });
  await expect.poll(async () => (await audioTapState(page)).contextStates, { timeout: 15000 }).toContain('running');
  await expect.poll(async () => (await audioTapState(page)).workletNodes, { timeout: 15000 }).toBeGreaterThanOrEqual(1);
  expect((await audioTapState(page)).workletErrors).toEqual([]);

  // The sandbox receives from the simulated RTL-SDR Blog V3: the bulletin repeats on the 146.55 MHz carrier every 18 s,
  // so there is no modelled passage to repeat. Six seconds of listening always holds some of the voice.
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-simulated', 'true');
  await expect(page.getByTestId('ham-engine')).toHaveAttribute('data-audio-state', 'playing', { timeout: 20000 });
  const onStation = await measureWorkletOutput(page, 6000);
  expect(onStation.contextState).toBe('running');
  expect(onStation.rmsDbfs, 'worklet output level on the station').toBeGreaterThan(-45);

  await sdr(page, 'volume').fill('0');
  await page.waitForTimeout(600);
  expect((await measureWorkletOutput(page, 1500)).rmsDbfs, 'volume 0').toBeLessThan(-90);

  const receiverIdx = (await audioTapState(page)).contextStates.lastIndexOf('running');
  expect(receiverIdx).toBeGreaterThanOrEqual(0);

  // Leave the scenario through the game menu: the receiver's audio context is closed
  const leaveView = page.locator('.immersive-view[open] .immersive-leave');
  if (await leaveView.isVisible()) await leaveView.click();
  const pauseMenu = page.locator('dialog#game-menu[open]');
  for (let i = 0; i < 3 && !(await pauseMenu.isVisible()); i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  }
  await page.locator('[data-action="return"]').click();
  await page.locator('[data-action="confirm"]').click();
  await expect.poll(async () => (await audioTapState(page)).contextStates[receiverIdx] === 'closed', { timeout: 30000 }).toBe(true);
});
