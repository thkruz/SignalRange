import { test } from '../fixtures/test-fixtures';
import {
  answerTechQuizzes,
  debugObjective,
  expectMissionComplete,
  inspectItem,
  openStationTab,
  openTechScenario,
  pttTransmit,
  repairFault,
  reviewMissionBrief,
  setMicGain,
  setTxPower,
  submitWorksheet,
  tuneRadio,
  waitForObjectiveComplete,
} from '../utils/ham-tech-helpers';
import { dismissDialogIfPresent } from '../utils/simulation-helpers';
import { simAdvance } from '../utils/test-clock';

test.use({ testClock: true });

/**
 * Campaign 3 Technician S3 "Your First Contact" - full completion through the Station tab.
 * Mirrors test/campaigns/ham-tech/s03.solve.test.ts. The clock steps through
 * the full listening window and the remote station's reply delay.
 */
test('ham-tech-s03 completes all objectives', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(300000);
  await openTechScenario(page, mc, 'ham-tech-s03');
  const step = async (title: string, id: string, quizzes = 0): Promise<void> => {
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

  // confirm-station-privileges
  await submitWorksheet(page, 's03-privileges', {
    band: 'Yes, it is inside Technician privileges',
    power: 'The minimum needed to communicate',
  });
  await step('Confirm the Station Privileges', 'confirm-station-privileges');

  // check-power-connection
  await inspectItem(page, 'ht');
  await inspectItem(page, 'ht-ant');
  await repairFault(page, 'ht-battery');
  await step('Check the Power Connection', 'check-power-connection');

  // review-antenna-clearance
  await submitWorksheet(page, 's03-exposure', { hold: 'Upright, with the antenna kept away from your head and body' });
  await step('Review the Antenna Clearance', 'review-antenna-clearance');

  // listen-before-calling (monitoring accrues on simulation ticks)
  // the 146.550 conversation runs for 35 s from the first monitoring; clear listening starts after it
  await simAdvance(page, 25000);
  await simAdvance(page, 25000);
  await step('Listen Before Calling', 'listen-before-calling');

  // make-first-call
  await pttTransmit(page, 'ht', { kind: 'call', target: 'W0SRC' }, 3);
  await simAdvance(page, 10000);
  await step('Make the First Call', 'make-first-call');

  // exchange-signal-report
  await pttTransmit(page, 'ht', { kind: 'reply', item: 'report' }, 3);
  await simAdvance(page, 10000);
  await step('Exchange a Signal Report', 'exchange-signal-report');

  // close-the-contact
  await pttTransmit(page, 'ht', { kind: 'identify' }, 3);
  await simAdvance(page, 10000);
  await step('Close the Contact', 'close-the-contact');
  await submitWorksheet(page, 's03-log', { entry: 'W0SRC, 146.550 MHz FM simplex, signal report' });
  await expectMissionComplete(page);
});

test('ham-tech-contact completes all objectives', async ({ page, missionControlPage: mc }) => {
  test.setTimeout(300000);
  await openTechScenario(page, mc, 'ham-tech-contact');
  const step = async (title: string, id: string, quizzes = 0): Promise<void> => {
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

  // confirm-station-privileges
  await submitWorksheet(page, 's03-privileges', {
    band: 'Yes, it is inside Technician privileges',
    power: 'The minimum needed to communicate',
    ident: 'At the end of the contact and at least every 10 minutes during it',
  });
  await step('Confirm the Station Privileges', 'confirm-station-privileges', 2);

  // check-power-connection
  await inspectItem(page, 'ht');
  await inspectItem(page, 'ht-ant');
  await repairFault(page, 'ht-battery');
  await step('Check the Power Connection', 'check-power-connection');

  // review-antenna-clearance
  await submitWorksheet(page, 's03-exposure', { hold: 'Upright, with the antenna kept away from your head and body', power: 'A lower transmit power' });
  await step('Review the Antenna Clearance', 'review-antenna-clearance', 3);

  // listen-before-calling (monitoring accrues on simulation ticks)
  await tuneRadio(page, 'ht', 146.55);
  await setTxPower(page, 'ht', 0.5);
  // the 146.550 conversation runs for 35 s from the first monitoring; clear listening starts after it
  await simAdvance(page, 25000);
  // a call over the conversation is a collision (visible failure, does not count as the first call)
  await pttTransmit(page, 'ht', { kind: 'call', target: 'W0SRC' }, 2);
  await simAdvance(page, 4000);
  await simAdvance(page, 20000);
  await step('Listen Before Calling', 'listen-before-calling');

  // make-first-call
  await pttTransmit(page, 'ht', { kind: 'call', target: 'W0SRC' }, 3);
  await simAdvance(page, 10000);
  await step('Make the First Call', 'make-first-call');

  // exchange-signal-report
  for (const item of ['name', 'location', 'report']) {
    await pttTransmit(page, 'ht', { kind: 'reply', item }, 3);
    await simAdvance(page, 10000);
  }
  // Sam reports distorted audio (handheld starts with the mic gain high); fix it and resend
  await setMicGain(page, 'ht', 5);
  await pttTransmit(page, 'ht', { kind: 'reply', item: 'report' }, 3);
  await simAdvance(page, 10000);
  await step('Exchange a Signal Report', 'exchange-signal-report', 3);

  // close-the-contact
  await pttTransmit(page, 'ht', { kind: 'identify' }, 3);
  await simAdvance(page, 10000);
  // last objective: completing it pops Mission Complete, which hides the checklist row
  await answerTechQuizzes(page, 2);

  await expectMissionComplete(page);
});
