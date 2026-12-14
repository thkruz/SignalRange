import { expect, test } from '../fixtures/test-fixtures';
import { addPartByDrag, benchPoint, layCable, openOpenBench, receiverSnr, station, unplugJumperFromAdapter } from '../utils/bench-build-helpers';

/**
 * Open bench (PDKW4): the paper tag on a laid cable opens into a type and length control that applies at once.
 * A new cable starts at the first preset, 3 m. 60 m of RG-58 loses far more at 146 MHz than 3 m, and the receiver shows it.
 */
test.use({ viewport: { width: 1366, height: 768 } });

const lengthOf = async (page: import('@playwright/test').Page, id: string) => (await station(page)).devices.find((d) => d.id === id)?.coax;

test('the tag sets the cable length and type, and 60 m of RG-58 is weaker than 3 m', async ({ page }) => {
  await openOpenBench(page);
  const ant = await addPartByDrag(page, 'vertical', await benchPoint(page, 0.45, 0.45));
  await unplugJumperFromAdapter(page);
  const coax = await layCable(page, `ham-port-${ant}-in`, 'ham-port-sdr-adapter-b');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).not.toBeNull();
  await page.waitForTimeout(1500);
  const snr3m = (await receiverSnr(page)) as number;

  expect((await lengthOf(page, coax))?.lengthM).toBe(3);
  await page.getByTestId(`ham-bench-tag-${coax}`).click();
  await expect(page.getByTestId(`ham-bench-tagcard-${coax}`)).toBeVisible();
  await page.getByTestId(`ham-bench-tag-step-${coax}-up`).click();
  await expect.poll(async () => (await lengthOf(page, coax))?.lengthM).toBe(3.5);
  await page.getByTestId(`ham-bench-tag-len-${coax}`).focus();
  await page.keyboard.press('PageUp');
  await expect.poll(async () => (await lengthOf(page, coax))?.lengthM).toBe(10);
  await page.getByTestId(`ham-bench-tag-len-${coax}`).focus();
  await page.keyboard.press('End');
  await expect.poll(async () => (await lengthOf(page, coax))?.lengthM).toBe(60);
  await expect(page.getByTestId(`ham-bench-tag-len-${coax}`)).toHaveAttribute('aria-valuetext', '60 m');
  await expect.poll(() => receiverSnr(page), { timeout: 15000 }).toBeLessThan(snr3m - 3);

  await page.getByTestId(`ham-bench-tag-type-${coax}-lmr400`).click();
  await expect.poll(async () => (await lengthOf(page, coax))?.type).toBe('lmr400');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(`ham-bench-tagcard-${coax}`)).toHaveCount(0);
  await expect(page.getByTestId(`ham-bench-tag-${coax}`)).toContainText('LMR-400, 60 m');
  // The pause menu stays shut: Escape only put the tag down
  await expect(page.locator('dialog#game-menu[open]')).toHaveCount(0);
});
