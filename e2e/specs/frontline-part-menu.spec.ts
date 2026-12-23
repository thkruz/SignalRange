import { expect, type Page, test } from '@playwright/test';
import { cameraStill, dismissDialogs, openFrontlineScenario } from '../utils/frontline-helpers';

/**
 * The right-click menu of the Campaign 6 site: act on a part, plug or cable from where the player stands.
 * Runs on whichever view the machine draws (3D or painted); the last test forces the paintings.
 */
const menu = (page: Page) => page.locator('.pp-menu');
const note = (page: Page) => page.locator('.pp-note');
const spot = (page: Page, id: string) => page.locator(`#site-stage [data-hotspot="${id}"]`);

async function open(page: Page): Promise<void> {
  await openFrontlineScenario(page, 8);
  await cameraStill(page);
  await dismissDialogs(page);
}

/** Right click a part, point at one of its plugs, click the action: two clicks */
async function act(page: Page, hotspot: string, child: string | null, item: string): Promise<string> {
  await dismissDialogs(page);
  await spot(page, hotspot).locator('.pp-pip-svg').click({ button: 'right' });
  await expect(menu(page)).toHaveCount(1);
  if (child) {
    await menu(page).first().locator(`[data-item="child:${child}"]`).hover();
    await expect(menu(page)).toHaveCount(2);
  }
  await menu(page).last().locator(`[data-item="${item}"]`).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator('#part-closeup-modal')).toBeHidden();
  await expect(note(page)).toContainText('Time used:');

  return note(page).innerText();
}

async function tour(page: Page): Promise<void> {
  expect(await act(page, 'site-in-router', 'skylink-cable:router', 'verb:wiggle')).toMatch(/Wiggle · SkyLink cable plug[\s\S]*15 s/u);
  expect(await act(page, 'site-in-vsat-modem', 'vsat-ifl:modem', 'verb:tighten')).toMatch(/Tighten · IFL F connector[\s\S]*30 s/u);
  expect(await act(page, 'site-in-vsat-modem', 'vsat-ifl', 'measure:cable-tester')).toMatch(/Cable tester · VSAT IFL[\s\S]*45 s/u);

  // Keyboard: Shift+F10 on the focused part, arrows, Enter; Escape hands focus back
  await dismissDialogs(page);
  const router = spot(page, 'site-in-router');
  await router.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(router).toBeFocused();
  await page.keyboard.press('ContextMenu');
  await expect(menu(page).locator('[data-item="verb:inspect"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  await expect(note(page)).toContainText('Inspect · SkyLink router');

  // The close-up shows the same history
  await router.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#part-closeup-modal')).toBeVisible();
  await expect(page.locator('#pcu-latest')).toContainText('Inspect');
  await expect(note(page)).toBeEmpty();
}

test.describe('Campaign 6 part menu', () => {
  test.setTimeout(240_000);

  test('wiggle, tighten and cable test take two clicks, and the keyboard reaches them', async ({ page }) => {
    await open(page);
    await expect(page.locator('#part-closeup-modal')).toBeHidden();
    await tour(page);
  });

  test('the menu works on the painted views', async ({ page }) => {
    await page.addInitScript(() => {
      const real = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        return type.startsWith('webgl') ? null : (real as (...args: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof real;
    });
    await open(page);
    await expect(page.locator('#site-stage img')).toBeVisible();
    await tour(page);
  });
});
