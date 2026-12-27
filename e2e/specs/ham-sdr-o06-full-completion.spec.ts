import { expect, test } from '../fixtures/test-fixtures';
import { putDownHeld } from '../utils/ham-sdr-helpers';
import { expectMissionComplete, openStationTab, openTechScenario, reveal, reviewMissionBrief, submitWorksheet } from '../utils/ham-tech-helpers';
import { SdrBench } from '../utils/sdr-opener-helpers';
import { simAdvance } from '../utils/test-clock';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** O6 "Length, Direction, Place" on the 3D bench. Mirrors test/campaigns/ham-sdr/opening-missions.test.ts. */
test('ham-sdr-o06 is played to the end', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(170000);
  await openTechScenario(page, mc, 'ham-sdr-o06');
  const b = new SdrBench(page, mc);
  /** A click on the dipole shows its settings beside it */
  const setting = (key: string) => page.getByTestId(`ham-bench-dipole-sdr-dipole-${key}`);
  const look = async (): Promise<void> => {
    await b.leave();
    await page.getByTestId('ham-bench-dev-sdr-dipole').focus();
    await page.keyboard.press('Enter');
  };
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);

  await b.visit(144.29);
  await submitWorksheet(page, 'o06-length', { arm: 49.6 });
  await b.step('Read the Start', 3);

  await look();
  for (const arm of ['len-a', 'len-b']) {
    await setting(arm).fill('49.5');
    await setting(arm).press('Enter');
  }
  await page.keyboard.press('Escape');
  await b.visit(144.29);
  await b.step('Set the Length', 2);

  await look();
  await setting('horizontal').click();
  await page.keyboard.press('Escape');
  await b.visit(144.29);
  await b.step('Turn It Level', 3);

  await look();
  await page.locator('.pv-panel').getByRole('button', { name: 'Put on the window sill' }).click();
  await page.keyboard.press('Escape');
  await b.visit(144.29);
  await b.step('Move It to the Sill', 2);

  await submitWorksheet(page, 'o06-result', {
    most: 'Turning it from upright to level',
    least: 'Moving it from the bench to the sill',
    why: 'The beacon sends with a level antenna, and the two must match',
    home: 'Probably some gain, and you measure how much',
  });
  await b.step('Say What Helped', 2);
  await (await reveal(page, 'ham-card-o06-schedule-toggle')).click();
  await expect(page.getByTestId('ham-card-o06-schedule-body')).toContainText('146.940 MHz FM');
  await page.getByTestId('ham-card-o06-phonetics-toggle').click();
  await page.screenshot({ path: test.info().outputPath('cards.png') });
  await putDownHeld(page);
  await b.program();
  await page.getByTestId('ham-sdr-sdr-mode-FM').click();
  await page.getByTestId('ham-sdr-sdr-bw-15000').click();
  await page.getByTestId('ham-sdr-sdr-squelch').fill('2');
  await b.visit(146.94);
  await page.getByTestId('ham-sdr-sdr-audio-start').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('ham-sdr-sdr-caption')).toContainText(/net|checking|message|crew/iu);
  await simAdvance(page, 31000);
  const history = page.getByTestId('ham-sdr-sdr-heard');
  await expect(history).toContainText('west gate at noon');
  await page.screenshot({ path: test.info().outputPath('net.png') });
  await expect(history.locator('[data-testid^="ham-rx-club-net-"]')).toHaveCount(7);
  await history.getByTestId('ham-rx-club-net-5').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('message.png') });
  await b.leave();
  await submitWorksheet(page, 'o06-net', {
    control: 'W0SRC',
    first: 'K0MAP',
    third: 'N0RCV',
    message: 'Meet at the west gate at noon',
    turns: 'Net control calls on one station at a time so signals do not overlap',
  });
  await b.leave();
  await expectMissionComplete(page);
});
