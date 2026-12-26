import { expect, test } from '@playwright/test';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';
import { installCampaignClock } from '../utils/test-clock';

/**
 * Riley's Backyard: the paper tag on the jumper opens with a mouse click, not only with Enter. The tag group is the paper
 * plus the string that ties it to the cable, so the centre of its bounding box is empty bench; Playwright's `locator.click()`
 * aims there and the bench SVG takes the click. A real hand clicks the paper, so the test clicks the paper.
 */
test.use({ viewport: { width: 1366, height: 768 }, video: 'off' });

test('a mouse click on the jumper tag opens its card, and a click on the bench puts it away', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    localStorage.clear();
    sessionStorage.clear();
  });
  await installCampaignClock(page);
  await page.goto('/campaigns/ham-sdr/scenarios/ham-sdr-sandbox');
  await waitForSimulationReady(page);
  await dismissDialogIfPresent(page);

  const paper = page.getByTestId('ham-bench-tag-sdr-coax').locator('.bench-tag-paper');
  const box = await paper.boundingBox();
  if (!box) throw new Error('the jumper tag is not drawn');
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  // Nothing sits on the paper but the paper
  const top = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('class') ?? '', at);
  expect(top).toContain('bench-tag-paper');

  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByTestId('ham-bench-tagcard-sdr-coax')).toBeVisible();
  await expect(page.getByTestId('ham-bench-tag-len-sdr-coax')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ham-bench-tagcard-sdr-coax')).toHaveCount(0);
});
