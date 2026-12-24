import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { waitForObjectiveComplete } from '../utils/ham-sdr-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';

/**
 * The River Watch, mission 1 "The Black Frame" (#485): the whole mission in the
 * browser, with the spacecraft and its ground system in the page. Starts at
 * 02:27:00Z, one minute after a pass; the time skip stops 60 s before the next
 * rise at 03:55:24Z. SR_SHOTS=<folder> keeps a picture of each stage.
 */
test.describe('The Black Frame full completion', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;
  let context: BrowserContext;
  let missionControl: MissionControlPage;
  let saved: { scenarioId: string; state: unknown };
  const errors: string[] = [];

  const shot = async (name: string): Promise<void> => {
    if (process.env.SR_SHOTS) {
      await page.screenshot({ path: `${process.env.SR_SHOTS}/m1-${name}.png` });
    }
  };
  const command = (name: string) => page.locator(`[data-command="${name}"]`);

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, userAgent: 'game-check/1.0' });
    await context.route('**/*', (route) => (['localhost', '127.0.0.1'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
    page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('Payload checkout')) {
        errors.push(message.text());
      }
    });
    await page.addInitScript(() => {
      (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
    });
    missionControl = new MissionControlPage(page);
    await missionControl.gotoScenario('river-watch', 'river-watch-scenario1');
    await waitForSimulationReady(page);
    await dismissDialogIfPresent(page);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test.beforeEach(() => {
    test.setTimeout(180_000);
  });

  test('starts with a black picture and no contact', async () => {
    await missionControl.selectGroundStation('VT-01');
    await missionControl.selectTab('payload');
    await expect(page.locator('[data-bay="a"] img')).toBeVisible();
    await expect(page.locator('[data-bay="a"] .pl-bay-facts')).toContainText('checksum OK');
    await expect(page.locator('#pl-contact')).toHaveText('NO CONTACT');
    await expect(command('openCover')).toBeDisabled();
    await waitForObjectiveComplete(missionControl, 'Take Over the Camera Console');
    await missionControl.closeChecklist();
    await dismissDialogIfPresent(page);
    await shot('1-black');
  });

  test('takes only the label that the telemetry supports', async () => {
    const facts = (await page.locator('[data-bay="a"] .pl-bay-facts').textContent()) ?? '';
    const captured = /captured (\d\d:\d\d:\d\dZ)/u.exec(facts)?.[1] ?? '';
    const rows = page.locator('#pl-readings button');
    const times = await rows.locator('span:first-child').allTextContents();
    // Newest first: the first reading that is not after the capture
    const row = rows.nth(times.findIndex((time) => time <= captured));
    await expect(row).toContainText('CLOSED');
    await row.click();

    await page.locator('input[name="pl-label"][value="missing-data"]').check();
    await page.locator('#pl-file').click();
    await expect(page.locator('#pl-verdict')).toContainText('Nothing is missing');
    await shot('2-refused');

    await page.locator('input[name="pl-label"][value="dark-reference"]').check();
    await page.locator('#pl-file').click();
    await expect(page.locator('#pl-record')).toContainText('dark reference');
    await waitForObjectiveComplete(missionControl, 'Explain the Black Picture');
    await missionControl.closeChecklist();
    await dismissDialogIfPresent(page);
  });

  test('skips to the next pass and opens the cover', async () => {
    await expect(page.locator('#time-skip-control')).toBeEnabled({ timeout: 15_000 });
    await page.locator('#time-skip-control').click();
    await page.locator('#time-skip-confirm-btn').click();
    await expect(page.locator('#pl-utc')).toHaveText(/^03:5/u, { timeout: 60_000 });
    await shot('3-before-rise');
    await expect(page.locator('#pl-contact')).toHaveText('IN CONTACT', { timeout: 120_000 });
    await expect(page.locator('#pl-cover')).toHaveText('CLOSED');
    await command('openCover').click();
    await expect(page.locator('#pl-cover')).toHaveText('OPEN');
    await waitForObjectiveComplete(missionControl, 'Open the Camera Cover');
    await missionControl.closeChecklist();
    await dismissDialogIfPresent(page);
    saved = await page.evaluate(() => (window as unknown as { __srTest: { captureCheckpoint(): { scenarioId: string; state: unknown } } }).__srTest.captureCheckpoint());
  });

  test('takes, downloads and approves the second picture', async () => {
    await command('capture').click();
    const capture = page
      .locator('#pl-history tr')
      .filter({ hasText: /Capture/u })
      .first();
    await expect(capture).toContainText('image 2', { timeout: 20_000 });
    await dismissDialogIfPresent(page);
    await command('list').click();
    const download = page.locator('[data-download]');
    await expect(download).toHaveCount(1, { timeout: 20_000 });
    await download.click();
    await expect(page.locator('[data-bay="b"] img')).toBeVisible({ timeout: 60_000 });
    await dismissDialogIfPresent(page);
    await shot('4-both');

    await page.locator('#pl-approve').click();
    await expect(page.locator('#pl-verdict')).toContainText('is black');
    await page.locator('#pl-picture').selectOption({ index: 1 });
    await page.locator('#pl-approve').click();
    await expect(page.locator('#pl-record')).toContainText('camera approved');
    await expect(page.getByText(/Mission Complete/iu).first()).toBeVisible({ timeout: 60_000 });
    await shot('5-complete');
    expect(errors).toEqual([]);
  });

  test('continues a saved mission in the middle of the pass', async () => {
    // Two open tabs share their state: the finished mission would complete this one
    await page.close();
    const resumed = await context.newPage();
    await resumed.addInitScript(
      (start) => {
        Object.assign(window, { AUTO_CLOSE_DIALOGS: true, __SR_START_CHECKPOINT__: start });
      },
      { ...saved, label: 'e2e mid-pass' }
    );
    const control = new MissionControlPage(resumed);
    await control.gotoScenario('river-watch', 'river-watch-scenario1');
    await waitForSimulationReady(resumed);
    await dismissDialogIfPresent(resumed);
    await control.selectGroundStation('VT-01');
    await control.selectTab('payload');
    await expect(resumed.locator('[data-bay="a"] img')).toBeVisible();
    await expect(resumed.locator('#pl-record')).toContainText('dark reference');
    await expect(resumed.locator('#pl-contact')).toHaveText('IN CONTACT', { timeout: 20_000 });
    await expect(resumed.locator('#pl-cover')).toHaveText('OPEN');
    await expect(resumed.locator('#pl-utc')).toHaveText(/^03:5[56]/u);
    await resumed.locator('[data-command="capture"]').click();
    // The ground system lists the images by itself after a capture, so this row may not be the newest
    await expect(
      resumed
        .locator('#pl-history tr')
        .filter({ hasText: /Capture/u })
        .first()
    ).toContainText('image 2', { timeout: 20_000 });
    await resumed.close();
  });
});
