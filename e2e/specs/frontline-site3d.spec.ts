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
  seen(x: number, y: number): string | null;
  keyOf(id: string, target?: string): string | null;
}

const hook = <T>(page: Page, read: 'status'): Promise<T> => page.evaluate((name) => (window as unknown as { __site3d: Hook }).__site3d[name]() as never, read);

async function open3d(page: Page, scenario: number): Promise<void> {
  await openFrontlineScenario(page, scenario);
  await cameraStill(page);
  test.skip((await hook<string>(page, 'status')) !== 'ready', 'No 3D graphics or site files here');
  await dismissDialogs(page);
}

/** One place on every target that is seen, with the pointer out of the way */
async function visiblePoints(page: Page, box: string): Promise<Array<{ key: string; x: number; y: number }>> {
  await page.mouse.move(1, 1);
  await cameraStill(page);

  return page.evaluate((sel) => {
    const site = (window as unknown as { __site3d: Hook }).__site3d;
    const r = document.querySelector(`${sel} canvas.site3d-canvas`)!.getBoundingClientRect();
    const found = new Map<string, Array<{ key: string; x: number; y: number }>>();
    for (let y = 4; y < r.height - 4; y += 3) {
      for (let x = 4; x < r.width - 4; x += 3) {
        const key = site.seen(x / r.width, y / r.height);
        // Away from the edge of the thing, where a pixel is half one and half the other, and not under a light of the faceplate
        const isInside = key !== null && [-2, 2].every((d) => site.seen((x + d) / r.width, y / r.height) === key && site.seen(x / r.width, (y + d) / r.height) === key);
        if (isInside && !document.elementFromPoint(r.left + x, r.top + y)?.closest('[data-fp-led]')) {
          const list = found.get(key) ?? [];
          list.push({ key, x: r.left + x, y: r.top + y });
          found.set(key, list);
        }
      }
    }

    return [...found.values()].map((list) => list[Math.floor(list.length / 2)]);
  }, box);
}

/** In a close-up, a click on what is seen of a part selects that part. Returns how many parts were clicked. */
async function clickEveryPart(page: Page, hotspot: string): Promise<number> {
  await dismissDialogs(page);
  await page.locator(`#site-stage [data-hotspot="${hotspot}"]`).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#pcu-stage canvas.site3d-canvas'), hotspot).toBeVisible();
  const keys = (await visiblePoints(page, '#pcu-stage')).map((p) => p.key);
  for (const key of keys) {
    // The click before this one may have moved the camera
    const at = (await visiblePoints(page, '#pcu-stage')).find((p) => p.key === key);
    if (at) {
      await page.mouse.click(at.x, at.y);
      const selected = page.locator('#pcu-overlay .pp-selected');
      await expect(selected, `${hotspot}: ${key}`).toHaveCount(1);
      const got = await selected.evaluate((el) =>
        (window as unknown as { __site3d: Hook }).__site3d.keyOf(el.getAttribute('data-sel') ?? '', el.getAttribute('data-target') ?? undefined)
      );
      expect(got, `${hotspot}: ${key}`).toBe(key);
      await cameraStill(page);
    }
  }
  await closeCloseup(page);
  await cameraStill(page);

  return keys.length;
}

/** In the view, a click on what is seen of a thing opens its close-up */
async function clickEveryThing(page: Page, expected: Record<string, string>): Promise<void> {
  await dismissDialogs(page);
  for (const [key, hotspot] of Object.entries(expected)) {
    const at = (await visiblePoints(page, '#site-stage')).find((p) => p.key === key);
    expect(at, key).toBeDefined();
    const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-hotspot]')?.getAttribute('data-hotspot'), [at!.x, at!.y]);
    expect(under, key).toBe(hotspot);
    await page.mouse.click(at!.x, at!.y);
    await expect(page.locator('#part-closeup-modal'), key).toBeVisible();
    await cameraStill(page);
    await closeCloseup(page);
    await cameraStill(page);
  }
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

  test('camp: a click on what you see of a thing selects that thing', async ({ page }) => {
    await open3d(page, 8);
    await clickEveryThing(page, {
      'skylink-router': 'site-in-router',
      laptop: 'site-in-laptop',
      'power-station': 'site-in-power-station',
      'power-strip': 'site-in-power-strip',
      'vsat-modem': 'site-in-vsat-modem',
    });
    expect(await clickEveryPart(page, 'site-in-power-station')).toBeGreaterThan(2);
    expect(await clickEveryPart(page, 'site-in-power-strip')).toBeGreaterThan(3);
    expect(await clickEveryPart(page, 'site-in-vsat-modem')).toBeGreaterThan(1);
    await goOutside(page);
    await clickEveryThing(page, { 'skylink-antenna': 'site-out-skylink-dish', 'vsat-antenna': 'site-out-vsat-dish', generator: 'site-out-generator' });
    expect(await clickEveryPart(page, 'site-out-generator')).toBe(3);
    expect(await clickEveryPart(page, 'site-out-vsat-lnb')).toBeGreaterThan(1);
  });

  test('a plug behind its device has no clickable area, and the camera moves only when it has to', async ({ page }) => {
    await open3d(page, 8);
    await dismissDialogs(page);
    await page.locator('#site-stage [data-hotspot="site-in-router"]').focus();
    await page.keyboard.press('Enter');
    await cameraStill(page);
    // What a click on the dot of a target reaches
    const atDot = (id: string): Promise<string | null | undefined> =>
      page.locator(`#pcu-overlay [data-sel="${id}"] .pp-marker`).evaluate((el) => {
        const r = el.getBoundingClientRect();

        return document
          .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          ?.closest('[data-sel]')
          ?.getAttribute('data-sel');
      });
    const device = (): Promise<number> => page.locator('#pcu-overlay [data-sel="cu-router"] .pp-region-box').evaluate((el) => el.getBoundingClientRect().x);
    expect(await atDot('cu-router-dc')).toBe('cu-router');
    const wide = await device();
    // The keyboard still reaches it, and the camera goes to where it is seen
    await page.locator('#pcu-overlay [data-sel="cu-router-dc"]').focus();
    await page.keyboard.press('Enter');
    await cameraStill(page);
    expect((await visiblePoints(page, '#pcu-stage')).map((p) => p.key)).toContain('router:dc');
    const near = await device();
    expect(Math.abs(near - wide)).toBeGreaterThan(20);
    // The second plug is in the picture now: nothing moves
    await page.locator('#pcu-overlay [data-sel="cu-router-cable"]').focus();
    await page.keyboard.press('Enter');
    await cameraStill(page);
    await expect(page.locator('#pcu-overlay [data-sel="cu-router-cable"]')).toHaveClass(/pp-selected/u);
    expect(Math.abs((await device()) - near)).toBeLessThan(2);
  });

  test('forward post: a click selects what you see', async ({ page }) => {
    await open3d(page, 13);
    await clickEveryThing(page, {
      generator: 'site-fwd-generator',
      laptop: 'site-fwd-laptop',
      'power-strip': 'site-fwd-power-box',
      'vsat-antenna': 'site-fwd-vsat-dish',
      'vsat-lnb': 'site-fwd-vsat-lnb',
    });
    expect(await clickEveryPart(page, 'site-fwd-router')).toBeGreaterThan(3);
    expect(await clickEveryPart(page, 'site-fwd-power-box')).toBeGreaterThan(3);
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
    await cameraStill(page);
    const after = (await dot.boundingBox())!;
    expect(Math.abs(after.x - box.x)).toBeGreaterThan(40);
    await page.mouse.click(after.x + after.width / 2, after.y + after.height / 2);
    await expect(page.locator('#part-closeup-modal')).toBeVisible();
    await cameraStill(page);
    await page.keyboard.press('Escape');
    await expect(page.locator('#part-closeup-modal')).toBeHidden();
  });
});
