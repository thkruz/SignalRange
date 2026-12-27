import { expect, test } from '../fixtures/test-fixtures';
import { putDownHeld } from '../utils/ham-sdr-helpers';
import { expectMissionComplete, openStationTab, openTechScenario, reveal, reviewMissionBrief, submitWorksheet } from '../utils/ham-tech-helpers';
import { SdrBench } from '../utils/sdr-opener-helpers';
import { advanceInRealTime } from '../utils/test-clock';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** O6 "Length, Direction, Place" on the 3D bench. Mirrors test/campaigns/ham-sdr/opening-missions.test.ts. */
test('ham-sdr-o06 is played to the end', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(265000);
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
  await expect(page.getByTestId('ham-card-o06-schedule-body')).toContainText('15:00 UTC (10:00 a.m. CDT)');
  await expect(page.getByTestId('ham-card-o06-schedule-body')).toContainText('146.940 MHz');
  await page.getByTestId('ham-card-o06-phonetics-toggle').click();
  await expect(page.getByTestId('ham-card-o06-phonetics-body').locator('table')).toContainText('X-ray');
  await page.getByTestId('ham-card-o06-phonetics-body').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('cards.png') });
  await putDownHeld(page);
  await b.program();
  await page.getByTestId('ham-sdr-sdr-mode-FM').click();
  await page.getByTestId('ham-sdr-sdr-bw-15000').click();
  await page.getByTestId('ham-sdr-sdr-squelch').fill('2');
  await b.visit(146.94);
  await expect(page.locator('.lt-clock:visible')).toHaveText(/^15:\d\d$/u);
  const history = page.getByTestId('ham-sdr-sdr-heard');
  const turns = history.locator('[data-testid^="ham-rx-club-net-"]');
  await expect(history).not.toContainText('100% readable');
  await look();
  await setting('vertical').click();
  await page.keyboard.press('Escape');
  await b.visit(146.94);
  await page.getByTestId('ham-sdr-sdr-audio-start').scrollIntoViewIfNeeded();
  const caption = page.getByTestId('ham-sdr-sdr-caption');
  const meter = page.locator('.sdr-live-numbers:visible');
  // Let the DSP run between ticks even on the manual test clock.
  const listenUntil = async (check: () => Promise<boolean>, seconds: number) => {
    for (let i = 0; i < seconds * 4; i++) {
      if (await check()) return;
      await advanceInRealTime(page, 250);
    }
    expect(await check(), await caption.innerText()).toBe(true);
  };
  await listenUntil(async () => /net|checking|traffic|crew|welcome|copied/iu.test(await caption.innerText()), 15);
  await page.screenshot({ path: test.info().outputPath('net.png') });
  await listenUntil(async () => (await caption.innerText()) === '(silence)' && (await meter.innerText()).includes('squelch closed'), 20);
  await listenUntil(async () => (await turns.count()) === 9 && (await history.innerText()).includes('repeater is free'), 85);
  await expect(history).toContainText('west gate at noon');
  await expect(history).toContainText('repeater is free');
  await history.getByTestId('ham-rx-club-net-6').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('message.png') });
  await b.leave();
  await submitWorksheet(page, 'o06-net', {
    control: 'W0ZQP',
    first: 'K0VQX',
    third: 'N0QXV',
    message: 'Meet at the west gate at noon',
    turns: 'Net control calls on one station at a time so signals do not overlap',
  });
  await b.leave();
  await expectMissionComplete(page);
});
