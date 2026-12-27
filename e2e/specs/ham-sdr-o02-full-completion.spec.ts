import { expect, test } from '../fixtures/test-fixtures';
import {
  answerTechQuizzes,
  expectMissionComplete,
  openStationTab,
  openTechScenario,
  reviewMissionBrief,
  submitWorksheet,
  tuneRadio,
  waitForObjectiveComplete,
  waitForReceiverReading,
} from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';
import { advanceInRealTime } from '../utils/test-clock';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** O2 "Too Much of a Good Thing" on the 3D bench. Mirrors test/campaigns/ham-sdr/opening-missions.test.ts. */
test('ham-sdr-o02 is played to the end', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(170000);
  await openTechScenario(page, mc, 'ham-sdr-o02');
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
  /** Unplug a mating from its close-up on the 3D bench */
  const unplug = async (testId: string): Promise<void> => {
    await leave();
    await dismissDialogIfPresent(page);
    await page.getByTestId(testId).focus();
    await page.keyboard.press('Enter');
    await page.locator('.pv-panel').getByRole('button', { name: 'Unplug' }).click();
    await page.keyboard.press('Escape');
  };
  /** Take one plug in hand and put it on another part, by keyboard */
  const join = async (from: string, to: string): Promise<void> => {
    await dismissDialogIfPresent(page);
    await page.getByTestId(from).focus();
    await page.keyboard.press('Enter');
    await page.getByTestId(to).focus();
    await page.keyboard.press('Enter');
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
  const gain = async (db: number): Promise<void> => {
    await program();
    await page.getByTestId('ham-sdr-sdr-gain').fill(String(db));
  };
  const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);
  await shot('01-bench');

  const original = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('[data-field-kit="cards"]').click();
  await expect(page.getByTestId('ham-card-us-listening-body')).toContainText('200 kHz');
  const card = page.getByTestId('ham-card-us-listening-body');
  await expect(card.getByRole('columnheader')).toHaveCount(4);
  await expect(card.getByRole('row')).toHaveCount(7);
  await expect(card).toBeInViewport({ ratio: 1 });
  expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot('01-band-card');
  await leave();
  if (original) await page.setViewportSize(original);
  await tune(89.1);
  await shot('02-weak-on-vertical');
  await submitWorksheet(page, 'o02-band', { filter: '200 kHz' });
  await shot('02-band');
  await step('Look for the College Station', 3);

  await gain(50);
  await advanceInRealTime(page, 1500);
  await shot('03-top-gain');
  await submitWorksheet(page, 'o02-floor', { floor: 'The noise floor jumped, the overload warning showed, and the station was still not clear' });
  await step('Turn It All the Way Up', 3);

  await unplug('ham-bench-conn-sdr-feed');
  await join('ham-port-sdr-coax-b', 'ham-port-sdr-dipole-in');
  await tune(89.1);
  await waitForReceiverReading(page, 'move-to-dipole', 1);
  await step('Try the Other Antenna', 2);

  await gain(28);
  await advanceInRealTime(page, 1500);
  await shot('04-good-gain');
  await submitWorksheet(page, 'o02-gain', { rule: 'Enough to see the station clearly above the noise, and less than what overloads the receiver' });
  await answerTechQuizzes(page, 4);
  await expectMissionComplete(page);
  await expect(page.locator('#level-complete-modal')).toBeVisible();
});
