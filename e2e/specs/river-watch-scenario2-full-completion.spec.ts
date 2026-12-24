import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { waitForObjectiveComplete } from '../utils/ham-sdr-helpers';
import { dismissDialogIfPresent, waitForSimulationReady } from '../utils/simulation-helpers';

/**
 * The River Watch, mission 2 "Still Turning" (#485): the whole mission in the
 * browser, over both passes. It starts at 16:19:00Z; REED-1 rises at 16:21:54Z and
 * 18:01:15Z. window.advanceClock shortens the waits; each jump ends well before
 * the next thing the player does. SR_SHOTS=<folder> keeps a picture of each stage.
 */
test.describe('Still Turning full completion', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;
  let context: BrowserContext;
  let missionControl: MissionControlPage;
  let saved: { scenarioId: string; state: unknown };
  const errors: string[] = [];

  const shot = async (name: string): Promise<void> => {
    if (process.env.SR_SHOTS) {
      await page.screenshot({ path: `${process.env.SR_SHOTS}/m2-${name}.png` });
    }
  };
  const command = (name: string) => page.locator(`[data-command="${name}"]`);
  /** Seconds of the day on the console's clock. */
  const utcS = async (on: Page = page): Promise<number> => {
    const [h, m, s] = ((await on.locator('#pl-utc').textContent()) ?? '').replace('Z', '').split(':').map(Number);
    return h * 3600 + m * 60 + s;
  };
  /** Moves the mission clock to a time of day and waits for the session to follow. */
  const goTo = async (time: string, on: Page = page): Promise<void> => {
    const [h, m, s] = time.split(':').map(Number);
    const target = h * 3600 + m * 60 + s;
    const ahead = target - (await utcS(on));
    if (ahead > 0) {
      await on.evaluate((ms) => (window as unknown as { advanceClock(ms: number): void }).advanceClock(ms), ahead * 1000);
    }
    await expect.poll(() => utcS(on), { timeout: 90_000 }).toBeGreaterThanOrEqual(target);
  };
  const next = async (objective: string): Promise<void> => {
    await waitForObjectiveComplete(missionControl, objective);
    await missionControl.closeChecklist();
    await dismissDialogIfPresent(page);
  };
  const checkpoint = () => page.evaluate(() => (window as unknown as { __srTest: { captureCheckpoint(): { scenarioId: string; state: unknown } } }).__srTest.captureCheckpoint());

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
    await missionControl.gotoScenario('river-watch', 'river-watch-scenario2');
    await waitForSimulationReady(page);
    await dismissDialogIfPresent(page);
  });

  test.afterAll(async () => {
    await context.close();
  });

  test.beforeEach(() => {
    test.setTimeout(180_000);
  });

  test('starts the turn on the first pass', async () => {
    await missionControl.selectGroundStation('VT-01');
    await missionControl.selectTab('payload');
    await expect(page.locator('#pl-contact')).toHaveText('NO CONTACT');
    await expect(page.locator('#pl-angle')).toHaveText('--');
    await expect(page.locator('#pl-windows li')).toHaveCount(2);
    await next('Open the River Desk Request');
    await shot('1-request');
    await goTo('16:22:05');
    await expect(page.locator('#pl-contact')).toHaveText('IN CONTACT', { timeout: 30_000 });
    await expect(page.locator('#pl-cover')).toHaveText('CLOSED', { timeout: 30_000 });
    await expect(page.locator('#pl-target')).toHaveText('The Sun');
    await command('nadir').click();
    await expect(page.locator('#pl-target')).toHaveText('Straight down', { timeout: 150_000 });
    await command('openCover').click();
    await expect(page.locator('#pl-cover')).toHaveText('OPEN', { timeout: 30_000 });
    await next('Start the Turn');
  });

  test('is still turning in the first window', async () => {
    await goTo('16:25:35');
    saved = await checkpoint();
    await goTo('16:25:50');
    await expect(page.locator('#pl-window')).toContainText('WINDOW OPEN');
    expect(Number.parseFloat((await page.locator('#pl-angle').textContent()) ?? '')).toBeGreaterThan(5);
    await page.locator('#pl-clear').click();
    await expect(page.locator('#pl-verdict')).toContainText('still turning');
    await shot('2-still-turning');
    await goTo('16:26:13');
    await next('Judge the First Window');
  });

  test('clears the camera on the second pass', async () => {
    await goTo('16:31:30');
    await expect(page.locator('#time-skip-control')).toBeEnabled({ timeout: 15_000 });
    await page.locator('#time-skip-control').click();
    await page.locator('#time-skip-confirm-btn').click();
    await expect(page.locator('#pl-utc')).toHaveText(/^18:0/u, { timeout: 90_000 });
    await goTo('18:03:40');
    await expect(page.locator('#pl-contact')).toHaveText('IN CONTACT', { timeout: 30_000 });
    await expect(page.locator('#pl-cover')).toHaveText('OPEN', { timeout: 30_000 });
    await expect(page.locator('#pl-angle')).toHaveText(/^[0-4]\.\d°$/u);
    await page.locator('#pl-clear').click();
    await expect(page.locator('#pl-verdict')).toContainText('Camera cleared');
    await next('Clear the Camera');
    await shot('3-cleared');
  });

  test('takes the picture in the window and files it', async () => {
    await goTo('18:04:42');
    await expect(page.locator('#pl-window')).toContainText('WINDOW OPEN');
    await command('capture').click();
    await expect(
      page
        .locator('#pl-history tr')
        .filter({ hasText: /Capture/u })
        .first()
    ).toContainText('image 1', { timeout: 20_000 });
    await expect(command('capture')).toBeDisabled();
    await next('Photograph Alder Narrows');
    await command('list').click();
    const download = page.locator('[data-download]');
    await expect(download).toHaveCount(1, { timeout: 20_000 });
    await download.click();
    await expect(page.locator('[data-bay="a"] img')).toBeVisible({ timeout: 60_000 });
    await next('Bring the River Down');
    await shot('4-river');
    await page.locator('#pl-slot').click();
    await expect(page.locator('#pl-record')).toContainText('Before the crest: picture 1');
    await expect(page.getByText(/Mission Complete/iu).first()).toBeVisible({ timeout: 60_000 });
    await shot('5-complete');
    expect(errors).toEqual([]);
  });

  test('a shot in the first window misses the river, and the second pass is still open', async () => {
    // Two open tabs share their state: the finished mission would complete this one
    await page.close();
    const resumed = await context.newPage();
    await resumed.addInitScript(
      (start) => {
        Object.assign(window, { AUTO_CLOSE_DIALOGS: true, __SR_START_CHECKPOINT__: start });
      },
      { ...saved, label: 'e2e mid-turn' }
    );
    const control = new MissionControlPage(resumed);
    await control.gotoScenario('river-watch', 'river-watch-scenario2');
    await waitForSimulationReady(resumed);
    await dismissDialogIfPresent(resumed);
    await control.selectGroundStation('VT-01');
    await control.selectTab('payload');
    await expect(resumed.locator('#pl-target')).toHaveText('Straight down', { timeout: 20_000 });
    await goTo('16:25:50', resumed);
    await resumed.locator('[data-command="capture"]').click();
    await expect(resumed.locator('#pl-record')).toContainText('not usable', { timeout: 20_000 });
    await expect(resumed.locator('#pl-record')).toContainText('still turning');
    await expect(resumed.locator('[data-command="capture"]')).toBeDisabled();
    await resumed.locator('[data-command="list"]').click();
    await resumed.locator('[data-download]').click({ timeout: 20_000 });
    await expect(resumed.locator('[data-bay="a"] img')).toBeVisible({ timeout: 60_000 });
    await dismissDialogIfPresent(resumed);
    if (process.env.SR_SHOTS) {
      await resumed.screenshot({ path: `${process.env.SR_SHOTS}/m2-6-missed.png` });
    }
    await expect(resumed.getByText(/Mission Failed|Objective Failed/iu)).toHaveCount(0);
    await resumed.close();
  });
});
