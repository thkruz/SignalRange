import { expect, test } from '../fixtures/test-fixtures';
import { answerTechQuizzes, expectMissionComplete, openStationTab, openTechScenario, reviewMissionBrief, submitWorksheet } from '../utils/ham-tech-helpers';
import { SdrBench } from '../utils/sdr-opener-helpers';
import { advanceInRealTime } from '../utils/test-clock';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** O4 "The Second Receiver" on the 3D bench. Mirrors test/campaigns/ham-sdr/opening-missions.test.ts. */
test('ham-sdr-o04 is played to the end', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(170000);
  await openTechScenario(page, mc, 'ham-sdr-o04');
  const b = new SdrBench(page, mc);
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);

  for (const mhz of [145.21, 147.95, 146.55]) await b.visit(mhz);
  await b.step('One Station at a Time', 4);

  await b.join('ham-port-usb-a', 'ham-port-laptop-usb2');
  await b.join('ham-port-wide-usb', 'ham-port-usb-b');
  await b.step('Power the Second Receiver', 0);

  await submitWorksheet(page, 'o04-tag', { limit: -5, handheld: 42, rule: 'An antenna, and never a transmitter' });
  await b.step('Read the Tag', 3);

  await b.unplug('ham-bench-conn-sdr-sma');
  await b.join('ham-port-wide-ant', 'ham-port-sdr-adapter-a');
  await b.pickReceiver('wide');
  await page.getByTestId('ham-engine-gain-lna').fill('32');
  await page.getByTestId('ham-engine-gain-vga').fill('30');
  await b.visit(146.55, 'wide');
  await b.step('Move the Antenna', 2);

  await b.program();
  await page.getByTestId('ham-sdr-wide-span').getByText('Full', { exact: true }).click();
  await submitWorksheet(page, 'o04-compare', {
    usb: 1,
    wide: 3,
    'narrow-job': 'The USB SDR: it hears one station just as well, with one gain to set',
    'wide-job': 'The wideband receiver, with its view set to show all three at once',
  });
  await b.step('Look Around', 3);
  await b.program();
  const speaker = page.getByTestId('ham-sdr-wide-audio-start');
  if ((await speaker.textContent()) === 'Start audio') await speaker.click();
  await page.getByTestId('ham-sdr-wide-squelch').fill('2');
  await b.visit(162.55, 'wide');
  await b.visit(145.21, 'wide');
  await page.getByTestId('ham-channel-store').click();
  await b.visit(462.5625, 'wide');
  await page.getByTestId('ham-sdr-wide-bw-12500').click();
  await page.getByTestId('ham-channel-store').click();
  await page.getByTestId('ham-channel-clear').click();
  await expect(page.getByTestId('ham-channel-confirm')).toBeVisible();
  await page.getByTestId('ham-channel-cancel').click();
  await expect(page.getByTestId('ham-channel-confirm')).toBeHidden();
  await expect(page.getByTestId('ham-channel-scan')).toBeEnabled();
  await page.getByTestId('ham-channel-next').click();

  await page.getByTestId('ham-channel-scan').click();
  await advanceInRealTime(page, 7500);
  await page.getByTestId('ham-channel-scan').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('scan.png') });
  await advanceInRealTime(page, 15000);
  await submitWorksheet(page, 'o04-log', { ridge: 'Weather radio', trail: 'FRS channel 1', club: '2 meter repeater output' });
  await b.leave();
  await expectMissionComplete(page);
});
