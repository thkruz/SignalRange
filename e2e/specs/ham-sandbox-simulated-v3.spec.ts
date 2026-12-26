import { mkdirSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { audioTapState, installAudioTap, measureWorkletOutput } from '../utils/audio-tap';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';
import { nextPaint } from '../utils/test-clock';

/**
 * Riley's Backyard (ham-sdr-sandbox) with no radio plugged in: the SDR program receives from the simulated RTL-SDR Blog
 * V3 (virtual FM broadcast stations and the bulletin on 146.55 MHz through the rftk front-end model, cu8 into the same
 * engine a real dongle feeds). The stations show in the engine's measured channel power, a station plays audio (level
 * probe, not by ear), and the top tuner gain drives the 8-bit converter into its rails until the overload warning shows.
 * Set SIM_V3_SHOTS to a folder to also save the evidence screenshots there.
 */
test.use({ viewport: { width: 1366, height: 768 }, video: 'off' });

const SHOTS = process.env.SIM_V3_SHOTS ?? '';

async function tune(page: Page, mhz: string): Promise<void> {
  await page.getByTestId('ham-sdr-sdr-freq-input').fill(mhz);
  await page.getByTestId('ham-sdr-sdr-freq-enter').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('aria-valuenow', String(Number(mhz)));
}

/** The engine's channel power at the tuned frequency, dBFS, once the receiver has measured a few blocks there. */
async function channelDbfs(page: Page): Promise<number> {
  await page.waitForTimeout(1500);
  // A station met for the first time is built on demand (about a second), so the reading can take longer than it did
  await expect.poll(() => page.getByTestId('ham-engine').getAttribute('data-channel-dbfs'), { message: 'the receiver reports a channel power', timeout: 15000 }).toBeTruthy();
  await page.waitForTimeout(1000);
  const v = await page.getByTestId('ham-engine').getAttribute('data-channel-dbfs');

  return Number(v);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await nextPaint(page);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('the sandbox receives from the simulated RTL-SDR Blog V3 when no radio is connected', async ({ page }) => {
  test.setTimeout(180000);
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

  // Started by itself, as an RTL-SDR, without opening the sound card
  const engine = page.getByTestId('ham-engine');
  await expect(engine).toHaveAttribute('data-state', 'running', { timeout: 30000 });
  await expect(engine).toHaveAttribute('data-simulated', 'true');
  await expect(page.getByTestId('ham-engine-status')).toContainText('Simulated RTL-SDR Blog V3');
  await expect(page.getByTestId('ham-engine-tuner-gain')).toBeVisible();
  expect((await audioTapState(page)).workletNodes).toBe(0);

  // The receiver channel (and its power reading) runs once the learner starts audio
  await page.getByTestId('ham-sdr-sdr-audio-start').click();
  await expect(engine).toHaveAttribute('data-audio-state', 'playing', { timeout: 20000 });

  // Stations on the spectrum: three neighbours in one 1 MHz view stand well above an empty channel
  await tune(page, '98.3');
  await page.getByTestId('ham-sdr-sdr-span-1000000').click();
  const empty = await channelDbfs(page);
  const levels: Record<string, number> = {};
  for (const mhz of ['96.9', '99.1', '101.1']) {
    await tune(page, mhz);
    levels[mhz] = await channelDbfs(page);
    expect(levels[mhz], `${mhz} MHz against the empty channel (${empty} dBFS)`).toBeGreaterThan(empty + 4);
  }
  // Different strengths, strongest at 99.1 MHz
  expect(levels['99.1']).toBeGreaterThan(levels['96.9']);
  expect(levels['96.9']).toBeGreaterThan(levels['101.1']);
  await tune(page, '99.1');
  await page.getByTestId('ham-sdr-sdr-centre').click();
  await page.waitForTimeout(1500);
  await shot(page, '01-fm-band-1mhz');

  // One station zoomed in, and its audio from the engine after a user gesture
  await tune(page, '99.1');
  await page.getByTestId('ham-sdr-sdr-span-250000').click();
  await expect(engine).toHaveAttribute('data-channel', 'wfm', { timeout: 15000 });
  await page.waitForTimeout(1000);
  const onStation = await measureWorkletOutput(page, 4000);
  expect(onStation.contextState).toBe('running');
  expect(onStation.rmsDbfs, 'worklet output level on 99.1 MHz').toBeGreaterThan(-45);
  await shot(page, '02-station-99.1-zoomed');

  // Low gain: the stations fall towards the converter's own noise
  const gain = page.getByTestId('ham-engine-tuner-gain');
  await gain.selectOption('0');
  const low = await channelDbfs(page);
  expect(low, 'channel power at 0 dB tuner gain against the default 8.7 dB').toBeLessThan(levels['99.1'] - 10);
  await expect(engine).toHaveAttribute('data-overload', 'false');
  await page.getByTestId('ham-sdr-sdr-span-1000000').click();
  await gain.scrollIntoViewIfNeeded();
  await shot(page, '03-low-gain-0db');

  // Top gain: the strongest station drives the 8-bit converter into its rails
  await gain.selectOption('49.6');
  await expect(engine).toHaveAttribute('data-overload', 'true', { timeout: 15000 });
  await expect(page.getByTestId('ham-engine-detail')).toContainText('Lower the tuner gain', { timeout: 10000 });
  // The rows are replaced at each refresh, so scroll the list and not a row in it
  await page.getByTestId('ham-engine-detail').scrollIntoViewIfNeeded();
  await shot(page, '04-clipping-49.6db');
  // biome-ignore lint/suspicious/noConsole: figures for the result report
  console.log(
    `sim-v3 e2e: empty ${empty} dBFS, levels ${JSON.stringify(levels)}, low-gain ${low} dBFS, full-scale ${await engine.getAttribute('data-full-scale-pct')}%, audio ${onStation.rmsDbfs.toFixed(1)} dBFS, cost ${await engine.getAttribute('data-cost')}, sim ${await engine.getAttribute('data-sim-cost')}`
  );

  // Back to a gain the strongest station fits (19.7 dB overloads on 99.1 MHz, as a real local does), and the warning clears
  await gain.selectOption('8.7');
  await expect(engine).toHaveAttribute('data-overload', 'false', { timeout: 15000 });
});
