import { expect, type Page, test } from '@playwright/test';
import { cameraStill, dismissDialogs, openFrontlineScenario } from '../utils/frontline-helpers';

/** Pulling a power cord on the Campaign 6 site: two clicks out, two clicks in, and the equipment really loses its supply. */
const menu = (page: Page) => page.locator('.pp-menu');
const item = (page: Page, name: RegExp) => menu(page).last().locator('[data-item]').filter({ hasText: name });

async function routerPowerMenu(page: Page): Promise<void> {
  await dismissDialogs(page);
  await page.locator('#site-stage [data-hotspot="site-in-router"] .pp-pip-svg').click({ button: 'right' });
  await item(page, /^\s*DC input/u).hover();
  await expect(menu(page)).toHaveCount(2);
}

test('the router cord comes out and goes back from the right-click menu', async ({ page }, info) => {
  test.setTimeout(180_000);
  await openFrontlineScenario(page, 8);
  await cameraStill(page);

  await routerPowerMenu(page);
  await expect(item(page, /^\s*Plug in/u)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('menu-in.png') });
  await item(page, /^\s*Unplug/u).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(page.locator('.pp-note')).toContainText(/Unplug[\s\S]*15 s/u);
  await page.screenshot({ path: info.outputPath('unplugged.png') });

  await routerPowerMenu(page);
  await expect(item(page, /^\s*(Unplug|Wiggle|Reseat)/u)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('menu-out.png') });
  await item(page, /^\s*Plug in/u).click();
  await expect(page.locator('.pp-note')).toContainText(/Plug in[\s\S]*45 s/u);

  // The status lights lie over the router in its close-up: a right click there gives the router's menu
  await dismissDialogs(page);
  await page.locator('#site-stage [data-hotspot="site-in-router"] .pp-pip-svg').click();
  await expect(page.locator('#part-closeup-modal')).toBeVisible();
  await cameraStill(page);
  await page.locator('.fp-lens-row [data-fp-led]').first().click({ button: 'right' });
  await expect(menu(page)).toContainText(/SkyLink router/iu);
  await page.screenshot({ path: info.outputPath('lens-menu.png') });
});
