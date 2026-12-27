import { expect, test } from '../fixtures/test-fixtures';
import { answerTechQuizzes, expectMissionComplete, openStationTab, openTechScenario, reviewMissionBrief, submitWorksheet } from '../utils/ham-tech-helpers';
import { SdrBench } from '../utils/sdr-opener-helpers';

test.use({ testClock: true, viewport: { width: 1600, height: 900 } });

/** O5 "How Far Off?" on the 3D bench. Mirrors test/campaigns/ham-sdr/opening-missions.test.ts. */
test('ham-sdr-o05 is played to the end', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(170000);
  await openTechScenario(page, mc, 'ham-sdr-o05');
  const b = new SdrBench(page, mc);
  await reviewMissionBrief(page, mc);
  await openStationTab(page, mc);

  await b.visit(446);
  await b.step('Find the Reference', 2);

  await b.span(25_000);
  await submitWorksheet(page, 'o05-measure', { side: 'Above it: the receiver reads high', hz: 400, ppm: 0.9 });
  await b.step('Measure the Error', 3);

  await b.program();
  const ppm = page.getByTestId('ham-sdr-sdr-ppm');
  await ppm.fill('0.9');
  await ppm.press('Enter');
  await expect(ppm).toHaveValue('0.9');
  await b.visit(446);
  await b.step('Correct It', 3);

  await b.visit(1296);
  await submitWorksheet(page, 'o05-higher', { at1296: 1296, at146: 146, why: 'Because the error in ppm is the same at every frequency' });
  await b.step('Check It Higher Up', 3);

  await submitWorksheet(page, 'o05-reference', {
    fm: 20,
    best: 'The club reference, locked to GPS, good to 0.01 ppm',
    rule: 'It is known better than the thing you are checking',
  });
  await b.leave();
  await answerTechQuizzes(page, 1);
  await expectMissionComplete(page);
});
