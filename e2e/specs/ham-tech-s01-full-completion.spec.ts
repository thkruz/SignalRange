import { expect, test } from '../fixtures/test-fixtures';
import {
  answerTechQuizzes,
  connectPorts,
  debugObjective,
  disconnectConnection,
  expectMissionComplete,
  inspectItem,
  openStationTab,
  openTechScenario,
  reviewMissionBrief,
  seatConnection,
  setFilterPreset,
  setSquelch,
  setVolume,
  submitWorksheet,
  tuneRadio,
  waitForObjectiveComplete,
} from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';
import { simAdvance } from '../utils/test-clock';

test.use({ testClock: true });

/**
 * Campaign 3 Technician S1 "The First Signal" - full completion through the Station tab.
 * Mirrors test/campaigns/ham-tech/s01.solve.test.ts. Quizzes surface once an objective's practical rows are done.
 */
const MESSAGE = "Saturday's antenna workshop begins at nine thirty";

test('ham-tech-s01 completes all objectives', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(170000);
  await openTechScenario(page, mc, 'ham-tech-s01');
  const step = async (title: string, id: string, quizzes = 0): Promise<void> => {
    const exit = page.locator('.immersive-view[open] .immersive-leave');
    if (await exit.isVisible()) await exit.click();
    if (quizzes > 0) await answerTechQuizzes(page, quizzes);
    await dismissDialogIfPresent(page);
    try {
      await waitForObjectiveComplete(mc, title);
    } catch (error) {
      console.log(`${id}: ${JSON.stringify(await debugObjective(page, id))}`);
      throw error;
    }
  };

  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);

  // trace-receive-path
  await submitWorksheet(page, 's01-trace', {
    order: {
      Antenna: 'Captures the radio wave',
      'Coax jumper': 'Carries the signal to the receiver',
      'SMA adapter': 'Changes the connector style',
      'USB SDR': 'Turns radio signals into data',
      Laptop: 'Shows the waterfall and plays the audio',
    },
  });
  await connectPorts(page, { device: 'sdr', port: 'usb' }, { device: 'laptop', port: 'usb1' });
  await step('Trace the Receive Path', 'trace-receive-path', 2);
  await page.getByTestId('ham-bench-dev-laptop').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ham-install-driver')).toBeDisabled();
  await page.getByTestId('ham-usb-keyboard').click();
  await page.getByTestId('ham-install-driver').click();
  await expect(page.getByText(/already works/u)).toBeVisible();
  await page.getByTestId('ham-usb-warning').click();
  await page.screenshot({ path: test.info().outputPath('usb-driver.png') });
  await page.getByTestId('ham-install-driver').click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByText('USB SDR receiver connected')).toBeVisible();
  await expect(page.getByTestId('ham-usb-warning')).toContainText('USB SDR receiver');
  await page.screenshot({ path: test.info().outputPath('usb-ready.png') });
  await step('Identify the Receiver', 'install-receiver-driver');

  // inspect-antenna-plug: inspect, pull the USB plug (the SDR has no switch), seat, plug back in
  await inspectItem(page, 'sdr-sma');
  await disconnectConnection(page, 'sdr.usb~laptop.usb1');
  await seatConnection(page, 'sdr-sma');
  await connectPorts(page, { device: 'sdr', port: 'usb' }, { device: 'laptop', port: 'usb1' });
  await step('Inspect the Antenna Plug', 'inspect-antenna-plug');

  // find-training-signal
  await tuneRadio(page, 'sdr', 146.55);
  await setFilterPreset(page, 'sdr', 15000);
  await step('Find the Training Signal', 'find-training-signal');

  // open-audio-path: volume first (squelch stays closed), then open the squelch
  await setVolume(page, 'sdr', 10);
  await simAdvance(page, 3000);
  await setSquelch(page, 'sdr', 0);
  await step('Open the Audio Path', 'open-audio-path', 3);

  // compare-filter-settings: narrow filter, then back to 15 kHz
  await setFilterPreset(page, 'sdr', 6000);
  await simAdvance(page, 3000);
  await setFilterPreset(page, 'sdr', 15000);
  await step('Compare the Filter Settings', 'compare-filter-settings', 3);

  // recover-message
  await submitWorksheet(page, 's01-message', { text: MESSAGE });
  await answerTechQuizzes(page, 2);
  await expectMissionComplete(page);
  expect(await page.locator('#level-complete-modal').isVisible()).toBe(true);
});
