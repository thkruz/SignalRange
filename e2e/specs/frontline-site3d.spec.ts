import { expect, type Page, test } from '@playwright/test';
import { cameraStill, closeCloseup, dismissDialogs, goInside, goOutside, openFrontlineScenario } from '../utils/frontline-helpers';

/**
 * The 3D site of Campaign 6. Needs real graphics hardware and the site files (public/assets/campaigns/frontline/site3d);
 * anywhere else the game shows the painted views, which the other frontline specs cover.
 */
interface Hook {
  status(): string;
  walking(): boolean;
  hit(x: number, y: number): string | null;
}

const hook = <T>(page: Page, read: 'status'): Promise<T> => page.evaluate((name) => (window as unknown as { __site3d: Hook }).__site3d[name]() as never, read);

async function open3d(page: Page, scenario: number): Promise<void> {
  await openFrontlineScenario(page, scenario);
  await cameraStill(page);
  test.skip((await hook<string>(page, 'status')) !== 'ready', 'No 3D graphics or site files here');
  await dismissDialogs(page);
}

/** Open every hotspot of the view with the keyboard, as before, and come back */
async function tour(page: Page): Promise<number> {
  const ids = await page.locator('#site-stage [data-hotspot]:not([data-action])').evaluateAll((els) => els.map((el) => el.getAttribute('data-hotspot') ?? ''));
  for (const id of ids) {
    await dismissDialogs(page);
    const spot = page.locator(`#site-stage [data-hotspot="${id}"]`);
    await spot.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#part-closeup-modal'), id).toBeVisible();
    await expect(page.locator('#pcu-stage canvas.site3d-canvas'), id).toBeVisible();
    await cameraStill(page);
    expect(await page.locator('#pcu-overlay [data-sel]').count(), id).toBeGreaterThan(0);
    await closeCloseup(page);
    await cameraStill(page);
    await expect(page.locator('#site-stage canvas.site3d-canvas'), id).toBeVisible();
  }

  return ids.length;
}

test.describe('Campaign 6 site in 3D', () => {
  test.setTimeout(240_000);

  test('camp: every hotspot opens its close-up, and the tent door works both ways', async ({ page }) => {
    await open3d(page, 8);
    expect(await tour(page)).toBeGreaterThan(3);
    await goOutside(page);
    await cameraStill(page);
    expect(await tour(page)).toBeGreaterThan(3);
    await goInside(page);
    await cameraStill(page);
    await expect(page.locator('#site-stage canvas.site3d-canvas')).toBeVisible();
  });

  test('forward post: a click selects the dish, and a drag only looks around', async ({ page }) => {
    await open3d(page, 13);
    const dot = page.locator('#site-stage [data-hotspot="site-fwd-vsat-dish"] circle').first();
    const box = (await dot.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 4 });
    await page.mouse.move(x + 140, y, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('#part-closeup-modal')).toBeHidden();
    const after = (await dot.boundingBox())!;
    expect(Math.abs(after.x - box.x)).toBeGreaterThan(40);
    await page.mouse.click(after.x + after.width / 2, after.y + after.height / 2);
    await expect(page.locator('#part-closeup-modal')).toBeVisible();
    await cameraStill(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#part-closeup-modal')).toBeHidden();
  });
});
