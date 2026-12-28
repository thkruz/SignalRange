import { expect, test } from '@playwright/test';
import { cameraStill, openFrontlineScenario } from '../utils/frontline-helpers';

for (const mission of [1, 11]) {
  test(`C6 M${mission} reuses the 3D clipboard on repeat opens`, async ({ page }, info) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width: 1440, height: 810 });
    await openFrontlineScenario(page, mission);
    await cameraStill(page);
    const board = page.locator('.held-board[data-held="clipboard"]');
    const picture = board.locator('canvas').first();
    await page.keyboard.press('c');
    await expect(picture).toBeVisible();
    const original = await picture.elementHandle();
    await page.screenshot({ path: info.outputPath(`0${mission === 1 ? 1 : 2}-clipboard.jpg`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(board).toHaveCount(0);
    await page.keyboard.press('c');
    await expect(picture).toBeVisible();
    expect(await picture.evaluate((canvas, saved) => canvas === saved, original)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(() => picture.evaluate((canvas, saved) => canvas !== saved, original)).toBe(true);
    await page.keyboard.press('Escape');
  });
}
