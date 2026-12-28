import { expect, type Locator, test } from '@playwright/test';
import { cameraStill, openFrontlineScenario } from '../utils/frontline-helpers';

/** Brightness of the middle of the sheet, 0 to 255: dark text needs a light sheet under it */
const paperLight = (picture: Locator): Promise<number> =>
  picture.evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    const [r, g, b, a] = canvas.getContext('2d')!.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data;

    return (((r + g + b) / 3) * a) / 255;
  });

for (const mission of [1, 11, 16]) {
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
    const light = await paperLight(picture);
    expect(light).toBeGreaterThan(200);
    await page.screenshot({ path: info.outputPath(`m${mission}-clipboard.jpg`), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await expect(board).toHaveCount(0);
    await page.keyboard.press('c');
    await expect(picture).toBeVisible();
    expect(await picture.evaluate((canvas, saved) => canvas === saved, original)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect.poll(() => picture.evaluate((canvas, saved) => canvas !== saved, original)).toBe(true);
    // The picture taken while loading looks like one taken in the finished scene
    expect(Math.abs((await paperLight(picture)) - light)).toBeLessThan(12);
    await page.keyboard.press('Escape');
  });
}
