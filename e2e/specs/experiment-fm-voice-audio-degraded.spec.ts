import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';

/**
 * Experiment HTQRV when the browser cannot play receiver audio (no Web Audio, or the worklet module fails to
 * load): the page still works, the live caption keeps advancing, and the SDR says audio is not available.
 */
test.use({ viewport: { width: 1366, height: 768 } });

const sdr = (page: Page, id: string) => page.getByTestId(`ham-sdr-sdr-${id}`);

async function openExperiment(page: Page): Promise<void> {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('htqrv ');
  await page.getByRole('button', { name: 'Check code' }).click();
  await page.getByRole('button', { name: 'Start experiment' }).click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeVisible({ timeout: 60000 });
}

async function expectGracefulWithoutAudio(page: Page): Promise<void> {
  await sdr(page, 'audio-start').click();
  await expect(page.locator('.sdr-audio-note')).toContainText('not available', { timeout: 30000 });
  await expect(sdr(page, 'audio-start')).toHaveText('Start audio');
  // Captions keep following the transmission without any audio
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        seen.add((await sdr(page, 'caption').textContent()) ?? '');

        return seen.size;
      },
      { timeout: 20000, intervals: [500] }
    )
    .toBeGreaterThanOrEqual(3);
  // The rest of the SDR still works: changing the filter updates the display
  await sdr(page, 'bw-6000').click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('data-filter-hz', '6000');
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeVisible();
}

test('no Web Audio at all: the page works, captions continue, a message says audio is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'AudioContext', { value: undefined, configurable: true });
    Object.defineProperty(window, 'webkitAudioContext', { value: undefined, configurable: true });
  });
  await openExperiment(page);
  await expectGracefulWithoutAudio(page);
});

test('the worklet module fails to load: the page works, captions continue, a message says audio is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const worklet = (window as unknown as { AudioWorklet?: { prototype: object } }).AudioWorklet;
    if (worklet) {
      Object.defineProperty(worklet.prototype, 'addModule', { value: () => Promise.reject(new Error('worklet blocked by test')), configurable: true });
    }
  });
  await openExperiment(page);
  await expectGracefulWithoutAudio(page);
});
