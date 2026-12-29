import { expect, type Page, test } from '@playwright/test';
import { cameraStill, dismissDialogs, openFrontlineScenario } from '../utils/frontline-helpers';

/** A plug the player pulls out hangs on its cable in the 3D site, and can be picked up there again. */
interface Hook {
  status(): string;
  seen(x: number, y: number): string | null;
  hit(x: number, y: number): string | null;
}

const KEY = 'strip:router';
const menu = (page: Page) => page.locator('.pp-menu');
const item = (page: Page, name: RegExp) => menu(page).last().locator('[data-item]').filter({ hasText: name });

/** Where the router's plug is seen in the close-up of the power strip, by the model in front there: its cord (the plug) or the strip (the socket) */
async function seenOn(page: Page, model: string): Promise<Array<{ x: number; y: number }>> {
  await page.mouse.move(1, 1);
  await cameraStill(page);

  return page.evaluate(
    ([key, name]) => {
      const site = (window as unknown as { __site3d: Hook }).__site3d;
      const r = document.querySelector('#pcu-stage canvas.site3d-canvas')!.getBoundingClientRect();
      const found: Array<{ x: number; y: number }> = [];
      for (let y = 4; y < r.height - 4; y += 4) {
        for (let x = 4; x < r.width - 4; x += 4) {
          const isInside = [-2, 0, 2].every((d) => site.seen((x + d) / r.width, y / r.height) === key && site.seen(x / r.width, (y + d) / r.height) === key);
          if (isInside && site.hit(x / r.width, y / r.height) === name) found.push({ x: r.left + x, y: r.top + y });
        }
      }

      return found;
    },
    [KEY, model] as const
  );
}

const middle = (list: Array<{ x: number; y: number }>) => list[Math.floor(list.length / 2)];
const picture = (page: Page) => page.locator('#pcu-stage').screenshot();

test('a pulled plug hangs on its cord, and goes back in from there', async ({ page }, info) => {
  // One reading of the whole picture takes 10 to 20 s where the 3D graphics are slow
  test.setTimeout(420_000);
  await openFrontlineScenario(page, 8);
  await cameraStill(page);
  test.skip((await page.evaluate(() => (window as unknown as { __site3d: Hook }).__site3d.status())) !== 'ready', 'No 3D graphics or site files here');
  await dismissDialogs(page);
  await page.locator('#site-stage [data-hotspot="site-in-power-strip"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#pcu-stage canvas.site3d-canvas')).toBeVisible();

  const before = await seenOn(page, 'table-wiring');
  expect(before.length).toBeGreaterThan(0);
  const covered = (await seenOn(page, 'power-strip')).length;
  await info.attach('in', { body: await picture(page), contentType: 'image/png' });
  await page.mouse.click(middle(before).x, middle(before).y, { button: 'right' });
  await expect(item(page, /^\s*Plug in/u)).toHaveCount(0);
  await item(page, /^\s*Unplug/u).click();
  await expect(menu(page)).toHaveCount(0);

  // The plug is somewhere else, and the socket it came from is still the same connector
  await expect.poll(async () => (await seenOn(page, 'power-strip')).length, { timeout: 30_000 }).toBeGreaterThan(covered);
  const hanging = await seenOn(page, 'table-wiring');
  expect(hanging.length).toBeGreaterThan(0);
  expect(Math.hypot(middle(hanging).x - middle(before).x, middle(hanging).y - middle(before).y)).toBeGreaterThan(20);
  await info.attach('out', { body: await picture(page), contentType: 'image/png' });

  await dismissDialogs(page);
  await page.mouse.click(middle(hanging).x, middle(hanging).y, { button: 'right' });
  await expect(item(page, /^\s*(Unplug|Wiggle|Reseat)/u)).toHaveCount(0);
  await item(page, /^\s*Plug in/u).click();
  await expect(menu(page)).toHaveCount(0);

  await expect.poll(async () => await seenOn(page, 'table-wiring'), { timeout: 120_000 }).toEqual(before);
  await info.attach('back', { body: await picture(page), contentType: 'image/png' });
});
