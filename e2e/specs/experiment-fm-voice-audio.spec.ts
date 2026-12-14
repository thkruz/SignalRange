import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';
import { audioTapState, installAudioTap, measureWorkletOutput } from '../utils/audio-tap';

/**
 * Experiment HTQRV receiver audio, supported browser. This spec FAILS when playback is unavailable: it asserts
 * the AudioContext runs, the worklet processor registered and was instantiated, and that measured worklet output
 * during speech has energy and changes between a 15 kHz and a 3 kHz receive filter. There is no carrier-only or
 * "audio not available" way to pass; the graceful-degradation spec covers browsers without audio.
 */
test.use({ viewport: { width: 1366, height: 768 } });

const sdr = (page: Page, id: string) => page.getByTestId(`ham-sdr-sdr-${id}`);

async function openExperimentWithAudioTap(page: Page): Promise<void> {
  await page.addInitScript(installAudioTap);
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('htqrv ');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeVisible({ timeout: 60000 });
}

/** Restart the recording from its first word, so the next window is all speech (the first 14 s of an 18 s cycle) */
async function measureSpeech(page: Page) {
  await sdr(page, 'audio-repeat').click();
  await page.waitForTimeout(500);

  return measureWorkletOutput(page, 4000);
}

test('receiver audio plays: context running, worklet registered, speech energy, filter changes the output', async ({ page }) => {
  test.setTimeout(120000);
  await openExperimentWithAudioTap(page);

  await sdr(page, 'audio-start').click();
  // Hard requirements: no "not available" text is accepted
  await expect(page.locator('.sdr-audio-note')).toHaveText('Audio on.', { timeout: 30000 });
  await expect(sdr(page, 'audio-start')).toHaveText('Stop audio');
  await expect.poll(async () => (await audioTapState(page)).contextStates, { timeout: 15000 }).toContain('running');
  await expect.poll(async () => (await audioTapState(page)).workletNodes, { timeout: 15000 }).toBeGreaterThanOrEqual(1);
  const registered = await audioTapState(page);
  expect(registered.workletErrors, 'processor construction errors').toEqual([]);
  expect(registered.analysers).toBeGreaterThanOrEqual(1);

  const wide = await measureSpeech(page);
  expect(wide.contextState).toBe('running');
  // Measured around -28 dBFS at the default volume; silence is -200
  expect(wide.rmsDbfs, 'worklet output level during speech at 15 kHz').toBeGreaterThan(-45);

  await sdr(page, 'bw-3000').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('data-filter-hz', '3000');
  const narrow = await measureSpeech(page);
  expect(narrow.rmsDbfs, 'worklet output level during speech at 3 kHz').toBeGreaterThan(-45);
  // Measured: energy above 3 kHz relative to the speech band is about 9 dB lower at 3 kHz than at 15 kHz
  expect(Math.abs(wide.highShareDb - narrow.highShareDb), `15 kHz ${wide.highShareDb.toFixed(1)} dB vs 3 kHz ${narrow.highShareDb.toFixed(1)} dB`).toBeGreaterThan(4);
});

test('volume 0 silences the measured output (the measurement can tell sound from silence)', async ({ page }) => {
  test.setTimeout(120000);
  await openExperimentWithAudioTap(page);
  await sdr(page, 'audio-start').click();
  await expect(page.locator('.sdr-audio-note')).toHaveText('Audio on.', { timeout: 30000 });
  const loud = await measureSpeech(page);
  expect(loud.rmsDbfs).toBeGreaterThan(-45);
  await sdr(page, 'volume').fill('0');
  await page.waitForTimeout(600);
  const quiet = await measureWorkletOutput(page, 1500);
  expect(quiet.rmsDbfs).toBeLessThan(-90);
});
