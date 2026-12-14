import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';

/**
 * Experiment HTQRV, "FM voice and receive bandwidth": the code slip opens the bench and SDR,
 * narrowing the receive filter degrades the bulletin, the audio button toggles, and Reset restores
 * the starting setup.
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

test('experiment code opens the SDR tuned to the bulletin', async ({ page }) => {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('ABCDE');
  await page.getByRole('button', { name: 'Check code' }).click();
  await expect(page.getByRole('button', { name: 'Start experiment' })).toBeHidden();

  await openExperiment(page);
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  await expect(canvas).toHaveAttribute('data-tuned-hz', '146550000');
  await expect(canvas).toHaveAttribute('data-span-hz', '100000');
  await expect(canvas).toHaveAttribute('data-filter-hz', '15000');
  await expect(sdr(page, 'audio')).toContainText('voice clear');
});

// The bulletin repeats every 18 s with about 3 s of carrier only at the end. During that gap the status reads
// "carrier only" whatever the filter is, so each check waits (up to 15 s, longer than the gap) for the specific
// speech-time status instead of accepting the gap text.
test('narrowing the receive filter loses words and restoring it brings them back', async ({ page }) => {
  await openExperiment(page);
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');

  await sdr(page, 'bw-6000').click();
  await expect(canvas).toHaveAttribute('data-filter-hz', '6000');
  await expect(sdr(page, 'audio')).toContainText('muffled', { timeout: 15000 });

  await sdr(page, 'bw-3000').click();
  await expect(canvas).toHaveAttribute('data-filter-hz', '3000');
  await expect(sdr(page, 'audio')).toContainText('no words', { timeout: 15000 });

  await sdr(page, 'bw-15000').click();
  await expect(canvas).toHaveAttribute('data-filter-hz', '15000');
  await expect(sdr(page, 'audio')).toContainText('voice clear', { timeout: 15000 });
});

test('the audio button toggles and the caption keeps running', async ({ page }) => {
  await openExperiment(page);
  const button = sdr(page, 'audio-start');
  await expect(button).toHaveText('Start audio');
  await button.focus();
  await page.keyboard.press('Enter');
  const note = page.locator('.sdr-audio-note');
  await expect(note).toHaveText(/Audio on\.|not available here/u);
  if ((await note.textContent())?.startsWith('Audio on')) {
    await expect(button).toHaveText('Stop audio');
    await expect(button).toHaveAttribute('aria-label', 'Stop receiver audio');
    await page.keyboard.press('Enter');
    await expect(button).toHaveText('Start audio');
    await expect(note).toHaveText('Audio off. The live caption and status continue.');
  }
  await expect(sdr(page, 'caption')).not.toBeEmpty();
});

test('Reset restores the starting receiver setup', async ({ page }) => {
  await openExperiment(page);
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  await sdr(page, 'bw-3000').click();
  await expect(canvas).toHaveAttribute('data-filter-hz', '3000');

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  const laptop = page.getByTestId('ham-bench-dev-laptop');
  // Reset rebuilds the session: the SDR window reopens or the bench shows, depending on the saved view
  await expect.poll(async () => (await canvas.isVisible()) || (await laptop.isVisible()), { timeout: 30000 }).toBe(true);
  if (!(await canvas.isVisible())) {
    await laptop.click();
    await page.getByRole('button', { name: /Open SkyWatcher SDR/u }).click();
  }
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-filter-hz', '15000');
  await expect(canvas).toHaveAttribute('data-tuned-hz', '146550000');
  await expect(sdr(page, 'audio-start')).toHaveText('Start audio');
});
