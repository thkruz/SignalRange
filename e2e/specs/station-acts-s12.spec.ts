import { expect, type Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { loadCheckpoint, startAtCheckpoint } from '../utils/checkpoints';
import { pressControl, readUnit, sitDown, standUp, stationRoom } from '../utils/room-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';
import { advanceUntil } from '../utils/test-clock';

/**
 * NATS S12, power-up-hpa: the amplifier was left in Local. Starts from the game saved as the step opens
 * (recapture: SR_CAPTURE=1 npx playwright test scenario12-full-completion).
 */
const NAME = 'nats-scenario12@power-up-hpa';
const REFUSED = 'Refused: HPA is in Local. Amplifier control is on the redundancy controller in Rack 1';

type Saved = ReturnType<typeof loadCheckpoint>;
type Steps = Array<{ isCompleted: boolean; objective: { id: string }; conditionStates: Array<{ isSatisfied: boolean; condition: { type: string } }> }>;

async function capture(page: Page): Promise<Saved> {
  return page.evaluate(() => (window as unknown as { __srTest: { captureCheckpoint(): unknown } }).__srTest.captureCheckpoint()) as Promise<Saved>;
}

async function hpaStep(page: Page): Promise<{ isCompleted: boolean; rows: Record<string, boolean> }> {
  const cp = await capture(page);
  const step = (cp.state as { objectiveStates: Steps }).objectiveStates.find((o) => o.objective.id === 'power-up-hpa');
  expect(step).toBeDefined();

  return { isCompleted: step!.isCompleted, rows: Object.fromEntries(step!.conditionStates.map((c) => [c.condition.type, c.isSatisfied])) };
}

async function resume(page: Page, cp?: Saved): Promise<MissionControlPage> {
  await page.addInitScript(() => {
    (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
  });
  await startAtCheckpoint(page, NAME, cp);
  await dismissDialogIfPresent(page);
  const mission = new MissionControlPage(page);
  await mission.selectGroundStation('VT-01');
  await mission.selectTab('tx-chain');

  return mission;
}

const power = (page: Page) => page.locator('#hpa-power:visible');

async function expectRefused(page: Page): Promise<void> {
  await power(page).click();
  await expect(page.getByText(REFUSED).filter({ visible: true }).first()).toBeVisible();
  await expect(power(page)).not.toBeChecked();
}

test.describe('S12 amplifier left in Local', () => {
  test.setTimeout(240000);

  test('the step cannot be finished from the console alone', async ({ page }) => {
    await resume(page);
    await expectRefused(page);
    await page.locator('#hpa-enable:visible').click();
    await expect(page.locator('#hpa-enable:visible')).not.toBeChecked();
    await page.evaluate(() => (window as unknown as { __srTest: { advance(ms: number): Promise<number> } }).__srTest.advance(30000));
    await expectRefused(page);

    const step = await hpaStep(page);
    expect(step.isCompleted).toBe(false);
    expect(step.rows['hpa-control-set']).toBe(false);
    expect(step.rows['equipment-powered']).toBe(false);
  });

  test('a game saved in the middle of the step goes on, with no 3D picture', async ({ browser }) => {
    const open = async (): Promise<Page> => {
      const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
      // The check before the mission is passed (without WebGL 2 no mission starts), then the room gets no picture: words and buttons
      await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
          return type === 'webgl2' && this.isConnected ? null : (get as (...args: unknown[]) => unknown).call(this, type, ...rest);
        } as typeof get;
      });

      return page;
    };

    const standUpWithoutPicture = async (page: Page): Promise<void> => {
      await standUp(page);
      await page.locator('.station-room-notice').getByRole('button', { name: 'OK' }).click();
    };

    const first = await open();
    await resume(first);
    await expectRefused(first);
    await standUpWithoutPicture(first);
    await readUnit(first, 'Redundancy controller');
    await pressControl(first, 'Remote');
    await advanceUntil(first, async () => (await hpaStep(first)).rows['hpa-control-set'] === true, { message: 'the amplifier is in Remote' });
    const saved = await capture(first);
    expect((await hpaStep(first)).isCompleted).toBe(false);
    await first.context().close();

    const page = await open();
    await resume(page, saved);
    await advanceUntil(page, async () => (await hpaStep(page)).rows['hpa-control-set'] === true, { message: 'the amplifier is still in Remote' });
    await standUpWithoutPicture(page);
    const readout = await readUnit(page, 'Redundancy controller');
    await expect(readout).toContainText('Control: Remote');
    await expect(stationRoom(page)).toHaveAttribute('data-spot', 'redundancy');
    await sitDown(page);
    await power(page).click();
    await expect(power(page)).toBeChecked();
    await advanceUntil(page, async () => (await hpaStep(page)).isCompleted, { message: 'the step is complete' });
    await page.context().close();
  });
});
