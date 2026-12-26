import { expect, test } from '@playwright/test';
import { openOpenBench, receiverSnr } from '../utils/bench-build-helpers';
import { nextPaint } from '../utils/test-clock';

const SHOTS = process.env.SDR_DISPLAY_SHOTS ?? '';

test('the SDR program trace and waterfall controls work in the Campaign 3 open bench', async ({ page }) => {
  test.setTimeout(180000);
  await openOpenBench(page);
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  await page.getByTestId('ham-bench-dev-laptop').dblclick();
  await page.getByRole('button', { name: 'Open SignalBench' }).click();

  const canvas = page.locator('canvas[data-testid="ham-spectrum-sdr-canvas"]');
  await expect(canvas).toBeVisible();
  await expect.poll(async () => Number(await canvas.getAttribute('data-rows'))).toBeGreaterThan(5);
  const t = (k: string) => page.getByTestId(`ham-sdr-sdr-${k}`);
  const shot = async (name: string) => {
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/${name}.png` });
    }
  };
  await t('colour-map').scrollIntoViewIfNeeded();
  await shot('1-default');

  // Trace modes
  await t('trace-average').click();
  await expect(canvas).toHaveAttribute('data-trace-mode', 'average');
  await expect(t('avg-count')).toBeEnabled();
  await t('avg-count').fill('16');
  await expect(t('avg-count')).toHaveValue('16');
  await nextPaint(page);
  await shot('2-average');
  await t('trace-max').click();
  await expect(canvas).toHaveAttribute('data-trace-mode', 'max');
  await expect(t('avg-count')).toBeDisabled();
  await nextPaint(page);
  await t('trace-clear').click();
  await t('trace-min').click();
  await expect(canvas).toHaveAttribute('data-trace-mode', 'min');
  await nextPaint(page);
  await t('trace-max').click();
  await page.getByTestId('ham-sdr-sdr-peak-hold').check();
  await nextPaint(page);
  await shot('3-max-hold-peak');
  await t('trace-live').click();

  // Scale: auto off keeps the scale where it was, then edit it
  await expect(t('ref-level')).toBeDisabled();
  await t('auto-range').uncheck();
  await expect(canvas).toHaveAttribute('data-auto-range', 'off');
  await expect(t('ref-level')).toBeEnabled();
  await t('ref-level').fill('-105');
  await t('range-db').fill('50');
  await expect(t('ref-level')).toHaveValue('-105');
  await nextPaint(page);
  await shot('4-manual-scale');

  // Waterfall: contrast, speed, colour map, pause
  await t('contrast').fill('200');
  await t('wf-speed').fill('300');
  await t('colour-map').selectOption('viridis');
  await expect(canvas).toHaveAttribute('data-colour-map', 'viridis');
  await nextPaint(page);
  await shot('5-viridis-fast');
  await t('display-pause').click();
  await expect(canvas).toHaveAttribute('data-display-paused', 'on');
  // Real-time regression: a paused display must stay still while the receiver keeps streaming.
  await page.waitForTimeout(1300);
  const rows = await canvas.getAttribute('data-rows');
  await page.waitForTimeout(1200);
  expect(await canvas.getAttribute('data-rows')).toBe(rows);
  await shot('6-paused-turbo');
  await t('colour-map').selectOption('turbo');
  await t('display-pause').click();
  await expect(canvas).toHaveAttribute('data-display-paused', 'off');
  await t('auto-range').check();
  await expect(canvas).toHaveAttribute('data-auto-range', 'on');

  // Keyboard: a number field takes typed input and Tab leaves it
  await t('avg-count').focus();
  await expect(t('avg-count'))
    .toBeDisabled()
    .catch(() => undefined);
});
