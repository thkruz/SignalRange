import { expect, test } from '../fixtures/test-fixtures';
import {
  answerTechQuizzes,
  connectPorts,
  disconnectConnection,
  expectMissionComplete,
  openStationTab,
  openTechScenario,
  reviewMissionBrief,
  submitWorksheet,
  tuneRadio,
  waitForObjectiveComplete,
} from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** O3 "Real or Radio?" on the 3D bench. Mirrors test/campaigns/ham-sdr/opening-missions.test.ts. */
test('ham-sdr-o03 is played to the end', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(170000);
  await openTechScenario(page, mc, 'ham-sdr-o03');
  // On the 3D bench the laptop itself starts SignalBench, and the program is left before hands go back to the bench
  const program = async (): Promise<void> => {
    await dismissDialogIfPresent(page);
    if (await page.getByTestId('ham-sdr-console').isVisible()) return;
    await page.getByTestId('ham-bench-dev-laptop').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('ham-sdr-console')).toBeVisible();
  };
  const leave = async (): Promise<void> => {
    const exit = page.locator('.immersive-view[open] .immersive-leave');
    if (await exit.isVisible()) await exit.click();
  };
  const tune = async (mhz: number): Promise<void> => {
    await program();
    await tuneRadio(page, 'sdr', mhz);
  };
  const step = async (title: string, quizzes: number): Promise<void> => {
    await leave();
    await answerTechQuizzes(page, quizzes);
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(mc, title);
  };
  /** Stay on a frequency long enough for the receiver to read it */
  const visit = async (mhz: number): Promise<void> => {
    await tune(mhz);
    await page.waitForTimeout(2500);
  };

  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);

  for (const mhz of [446.1, 446.4003, 445.5027]) await visit(mhz);
  await step('Read the Marks', 4);

  await leave();
  await disconnectConnection(page, 'sdr-sma');
  await connectPorts(page, { device: 'sdr', port: 'ant' }, { device: 'term', port: 'in' });
  await visit(446.1);
  await step('Take the Antenna Off', 1);

  for (const mhz of [446.4003, 445.5027]) await visit(mhz);
  await step('Check the Lines', 3);

  await visit(447.2);
  await step('Move the Receiver', 2);

  await leave();
  await disconnectConnection(page, 'sdr.ant~term.in');
  await connectPorts(page, { device: 'sdr', port: 'ant' }, { device: 'sdr-adapter', port: 'a' });
  await visit(446.1);
  await submitWorksheet(page, 'o03-sort', { m445503: 'Made by the receiver', center: 'Made by the receiver', m446100: 'On the air', m446400: 'Made by the receiver' });
  await answerTechQuizzes(page, 2);
  await expectMissionComplete(page);
});
