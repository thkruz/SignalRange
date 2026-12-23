import { expect, type Page, test } from '@playwright/test';
import { cameraStill, dismissDialogs, openFrontlineScenario } from '../utils/frontline-helpers';

/**
 * Inspect on a connector of the Campaign 6 site shows the connector itself, beside the words of the result.
 * Only where the site is drawn in 3D: on the painted views the words are the whole answer.
 */
const view = (page: Page) => page.locator('.cv-view');
const canvas = (page: Page) => page.locator('.cv-view canvas');
const note = (page: Page) => page.locator('.pp-note');
const menu = (page: Page) => page.locator('.pp-menu');

async function open(page: Page): Promise<void> {
  await openFrontlineScenario(page, 8);
  await cameraStill(page);
  await dismissDialogs(page);
}

async function inspect(page: Page, hotspot: string, connector: string): Promise<void> {
  await page.locator(`#site-stage [data-hotspot="${hotspot}"] .pp-pip-svg`).click({ button: 'right' });
  await menu(page).first().locator(`[data-item="child:${connector}"]`).hover();
  await menu(page).last().locator('[data-item="verb:inspect"]').click();
  await expect(note(page)).toContainText('Time used:');
}

/** Damage no scenario has yet, put in with the trainer's own box */
async function breakIt(page: Page, kind: string, target: string): Promise<void> {
  // The button is only offered in the sandbox, and the box may lie under other panels
  const click = (selector: string): Promise<void> => page.locator(selector).evaluate((el) => (el as HTMLElement).click());
  await click('#site-open-trainer');
  await page.locator('#pt-kind').selectOption(kind);
  await page.locator('#pt-target').selectOption(target);
  await click('#pt-inject');
  await click('#plant-trainer-box-close');
  await expect(page.locator('.pp-trainer')).toBeHidden();
}

/** Share of the finished picture that is the green of copper salts */
const green = (page: Page): Promise<number> =>
  canvas(page).evaluate((el) => {
    const source = el as HTMLCanvasElement;
    const copy = document.createElement('canvas');
    copy.width = source.width;
    copy.height = source.height;
    const g = copy.getContext('2d') as CanvasRenderingContext2D;
    g.drawImage(source, 0, 0);
    const { data } = g.getImageData(0, 0, copy.width, copy.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 1] > data[i] + 18 && data[i + 1] > data[i + 2] + 4) n++;

    return n / (data.length / 4);
  });

test.describe('Campaign 6 connector view', () => {
  test.setTimeout(240_000);

  test('Inspect shows a clean connector clean and a corroded one green', async ({ page }) => {
    await open(page);
    const status = await page.evaluate(() => (window as unknown as { __site3d?: { status(): string } }).__site3d?.status());
    test.skip(status !== 'ready', 'This machine draws the painted views');

    await inspect(page, 'site-in-vsat-modem', 'modem:dc');
    await expect(canvas(page)).toHaveAttribute('data-still', 'true', { timeout: 60_000 });
    expect(await green(page)).toBeLessThan(0.0005);
    await breakIt(page, 'corrosion', 'modem:dc');
    // With the picture still open, the next menu takes no extra click
    await expect(view(page)).toHaveCount(1);
    await inspect(page, 'site-in-vsat-modem', 'modem:dc');
    await expect(note(page)).toContainText(/crust|powder/u);
    await expect(canvas(page)).toHaveAttribute('data-still', 'true', { timeout: 60_000 });
    expect(await green(page)).toBeGreaterThan(0.003);

    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveCount(0);
    await expect(note(page)).toBeEmpty();
  });
});
