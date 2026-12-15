import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/test-fixtures';

/**
 * Experiment HTQRV, "FM voice and receive bandwidth": the code slip opens the bench and SDR,
 * narrowing the receive filter degrades the bulletin, the audio button toggles, and Reset restores
 * the starting setup (from the bench and from the SDR menu bar), and Leave returns to the campaigns.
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

// Words that only the "Describe reception quality" option may put in the status line
const INTERPRETIVE = /voice clear|muffled|clipped|noisy|no words|% of the words|hiss only|narrower than the signal/u;
const CARRIER_GAP = /carrier only/u;

const caption = (page: Page) => sdr(page, 'caption');

/**
 * The bulletin repeats every 18 s with about 3 s of carrier only at the end. Wait (longer than the gap) for the
 * speech-time caption: neither the gap placeholder nor empty. A carrier-only reading never counts as speech.
 */
async function speechCaption(page: Page): Promise<string> {
  let text = '';
  await expect
    .poll(
      async () => {
        text = ((await caption(page).textContent()) ?? '').trim();

        return text !== '' && !CARRIER_GAP.test(text);
      },
      { timeout: 20000, message: 'speech-time caption (not the carrier-only gap)' }
    )
    .toBe(true);

  return text;
}

/** Number of words the receiver dropped from the caption (each shown as an ellipsis) */
const droppedWords = (text: string): number => (text.match(/…/gu) ?? []).length;

async function setFilter(page: Page, hz: 15000 | 6000 | 3000): Promise<void> {
  await sdr(page, `bw-${hz}`).click();
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toHaveAttribute('data-filter-hz', String(hz));
}

test('experiment code opens the SDR tuned to the bulletin with a neutral status', async ({ page }) => {
  await page.goto('/experiment');
  await page.getByLabel('Experiment code').fill('ABCDE');
  await page.getByRole('button', { name: 'Check code' }).click();
  await expect(page.getByRole('button', { name: 'Start experiment' })).toBeHidden();

  await openExperiment(page);
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  await expect(canvas).toHaveAttribute('data-tuned-hz', '146550000');
  await expect(canvas).toHaveAttribute('data-span-hz', '100000');
  await expect(canvas).toHaveAttribute('data-filter-hz', '15000');
  await expect(sdr(page, 'describe')).not.toBeChecked();
  // Neutral by default: audio-off prefix, what is tuned, and no interpretation of the reception
  await expect(sdr(page, 'audio')).toContainText('Audio is off.');
  await expect(sdr(page, 'audio')).toContainText(/tuned on the carrier|carrier only, between repeats/u);
  await expect(sdr(page, 'audio')).not.toHaveText(INTERPRETIVE);
});

test('narrowing the receive filter degrades the caption and restoring it brings the words back', async ({ page }) => {
  test.setTimeout(120000);
  await openExperiment(page);

  // 15 kHz: every word, no gaps
  const wide = await speechCaption(page);
  expect(droppedWords(wide), `15 kHz caption: ${wide}`).toBe(0);
  expect(wide).not.toContain('(no words recovered)');

  // 6 kHz: some words lost, some kept
  await setFilter(page, 6000);
  await expect.poll(async () => droppedWords(await speechCaption(page)), { timeout: 30000 }).toBeGreaterThan(0);
  const mid = await speechCaption(page);
  expect(mid.replace(/…/gu, '').trim().length, `6 kHz caption keeps some words: ${mid}`).toBeGreaterThan(0);
  expect(mid).not.toContain('(no words recovered)');

  // 3 kHz: nothing recovered
  await setFilter(page, 3000);
  await expect.poll(async () => speechCaption(page), { timeout: 30000 }).toBe('(no words recovered)');

  // Back to 15 kHz: whole sentences return
  await setFilter(page, 15000);
  await expect
    .poll(
      async () => {
        const t = await speechCaption(page);

        return droppedWords(t) === 0 && t !== '(no words recovered)';
      },
      { timeout: 30000 }
    )
    .toBe(true);

  // The neutral status never interpreted any of this
  await expect(sdr(page, 'audio')).not.toHaveText(INTERPRETIVE);
});

test('"Describe reception quality" adds interpretive wording that differs between 15 kHz and 3 kHz', async ({ page }) => {
  test.setTimeout(120000);
  await openExperiment(page);
  const status = sdr(page, 'audio');
  const readStatus = async (): Promise<string> => ((await status.textContent()) ?? '').trim();

  await sdr(page, 'describe').check();
  // The description is about speech, so wait out the carrier-only gap
  await expect.poll(readStatus, { timeout: 20000 }).not.toMatch(CARRIER_GAP);
  await expect(status).toContainText(/voice clear/u);
  const wide = await readStatus();

  await setFilter(page, 3000);
  await expect.poll(readStatus, { timeout: 30000 }).toMatch(/no words/u);
  const narrow = await readStatus();
  expect(narrow).not.toBe(wide);
  expect(narrow).not.toContain('voice clear');

  await setFilter(page, 6000);
  await expect.poll(readStatus, { timeout: 30000 }).toMatch(/muffled/u);
  expect(await readStatus()).toMatch(/% of the words/u);

  // Unticking returns to the neutral wording
  await sdr(page, 'describe').uncheck();
  await expect(status).not.toHaveText(INTERPRETIVE);
});

test('HEARD EARLIER starts empty and gains one entry after Record reading', async ({ page }) => {
  await openExperiment(page);
  const heard = sdr(page, 'heard');
  await expect(heard).toContainText('Nothing recorded yet.');
  await expect(page.getByTestId('ham-sdr-recorded-1')).toHaveCount(0);

  await sdr(page, 'record').click();
  await expect(page.getByTestId('ham-sdr-recorded-1')).toHaveCount(1);
  await expect(heard).not.toContainText('Nothing recorded yet.');
  await expect(heard.locator('.ham-sdr-recorded')).toHaveCount(1);
  await expect(page.getByTestId('ham-sdr-recorded-1')).toContainText('Reading 1:');
  await expect(page.getByTestId('ham-sdr-recorded-1')).toContainText('146.550 MHz');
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
    await laptop.dblclick();
    await page.getByRole('button', { name: /Open SkyWatcher SDR/u }).click();
  }
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute('data-filter-hz', '15000');
  await expect(canvas).toHaveAttribute('data-tuned-hz', '146550000');
  await expect(sdr(page, 'audio-start')).toHaveText('Start audio');
});

test('Reset in the SDR menu bar restores the authored start settings and view', async ({ page }) => {
  await openExperiment(page);
  const canvas = page.getByTestId('ham-spectrum-sdr-canvas');
  await setFilter(page, 3000);
  await sdr(page, 'describe').check();

  await page.locator('#ham-console-reset').click();
  // Nothing was recorded, so there is no confirm step; the session rebuilds into the starting SDR view
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await expect(canvas).toHaveAttribute('data-filter-hz', '15000');
  await expect(canvas).toHaveAttribute('data-tuned-hz', '146550000');
  await expect(canvas).toHaveAttribute('data-span-hz', '100000');
  await expect(sdr(page, 'audio-start')).toHaveText('Start audio');
  await expect(sdr(page, 'describe')).not.toBeChecked();
});

test('Reset after recording asks first, then clears HEARD EARLIER', async ({ page }) => {
  await openExperiment(page);
  await sdr(page, 'record').click();
  await expect(page.getByTestId('ham-sdr-recorded-1')).toHaveCount(1);

  await page.locator('#ham-console-reset').click();
  await expect(page.getByText('Reset the station? Your recorded readings are cleared.')).toBeVisible();
  await page.getByRole('button', { name: 'Keep going' }).click();
  await expect(page.getByTestId('ham-sdr-recorded-1')).toHaveCount(1);

  await page.locator('#ham-console-reset').click();
  await page.getByRole('button', { name: 'Yes, reset' }).click();
  await expect(sdr(page, 'heard')).toContainText('Nothing recorded yet.', { timeout: 30000 });
  await expect(page.getByTestId('ham-sdr-recorded-1')).toHaveCount(0);
});

test('Leave in the SDR menu bar returns to the campaigns home', async ({ page }) => {
  await openExperiment(page);
  await page.locator('#ham-console-leave').click();
  await expect(page.getByText('Leave the experiment? The station is not saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Yes, leave' }).click();
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 30000 }).toBe('/');
  await expect(page.getByTestId('ham-spectrum-sdr-canvas')).toBeHidden();
});
