import { expect, Page, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { advanceMissionClockBy } from '../utils/ccs-helpers';
import { advanceMissionClockToUtc, domClick, waitForObjectiveComplete } from '../utils/ham-sdr-helpers';
import {
  answerSystemQuiz,
  closeWorkingDocumentIfOpen,
  expectDashboardAlarm,
  fillAndChange,
  parkAntenna,
  programTrack,
  setRxModemFrequency,
  setSwitch,
} from '../utils/nats-eu-helpers';
import { readUnit, sitDown, standUp } from '../utils/room-helpers';
import { answerDecision, dismissDialogIfPresent, expectSimText, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, simAdvance } from '../utils/test-clock';

/**
 * nats-eu Scenario 20 "False Time" - full completion (Gray Zone 4/8).
 *
 * A GNSS spoofer local to Galway from 05:08 to 05:36 walks the GNSS vs REF
 * delta-T at 2 us/s while the constellation panel stays LOCKED with a full satellite count.
 * Shetland reads +0.0. Call it (decision graded on timing-drifting AND
 * gnss-constellation-healthy), GNSS switch down, fly SAR-1 in holdover, flag
 * the skew entry and report, probe the sky after LOS (still walking - back
 * down), probe again after 05:36 (still - stays up), SAR-2 on true time,
 * debrief. Clock starts 2027-04-19 05:00:00Z:
 *   MERIDIAN-SAR-1  AOS 05:21:59Z  max el 29.2 deg at 05:26:45Z  LOS 05:30:18Z (5 deg; horizon 05:31:28Z)
 *   MERIDIAN-SAR-2  AOS 05:44:00Z  max el 27.0 deg at 05:48:44Z  LOS 05:53:29Z
 *   spoofer         05:08:00Z .. 05:36:00Z (GW-01 only)
 *
 * Objective flow (18):
 *  1. review-mission-brief  2. dashboard-sweep      3. timing-baseline
 *  4. rx-chain-ready        5. preposition-for-aos  6. spot-the-walk
 *  7. cross-check-sh02      8. look-at-the-unit     9. call-the-lie
 * 10. go-to-holdover       11. acquire-sar1        12. decode-on-holdover
 * 13. report-the-attack    14. probe-the-sky       15. all-clear
 * 16. acquire-sar2         17. decode-sar2         18. close-and-debrief
 */
test.describe('nats-eu Scenario 20 Full Completion', () => {
  test.describe.configure({ mode: 'serial' });

  let page: Page;
  let context: import('@playwright/test').BrowserContext;
  let missionControl: MissionControlPage;

  /** GNSS vs REF delta-T as the GPS Timing tab currently shows it, in microseconds. */
  const readOffsetUs = async (): Promise<number> => {
    const text = (await page.locator('#gpsdo-time-offset').textContent()) ?? '';
    return parseFloat(text.replace(/[^\d.+-]/g, ''));
  };

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();

    await page.addInitScript(() => {
      (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
      localStorage.clear();
      sessionStorage.clear();
    });

    missionControl = new MissionControlPage(page);
    await missionControl.gotoScenario('nats-eu', 'nats-eu-scenario20');
    await waitForSimulationReady(page);
    await missionControl.dismissDialogIfPresent();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test.beforeEach(async () => {
    test.setTimeout(120000);
  });

  test('[review-mission-brief] reads the brief and the spoof signature', async () => {
    await missionControl.openMissionBrief();
    await missionControl.closeMissionBrief();
    await answerSystemQuiz(page, 'A healthy constellation - LOCKED, a full satellite count');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Read the Brief');
  });

  test('[dashboard-sweep] reads the board: AGC no-carrier warning, no faults', async () => {
    await missionControl.selectGroundStation('GW-01');
    await missionControl.selectTab('dashboard');
    await expectDashboardAlarm(page, 'AGC on noise only');
    await answerSystemQuiz(page, 'RX AGC on noise only');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'GW-01 Dashboard Sweep');
  });

  test('[timing-baseline] observes the GPSDO and reads a zero delta-T', async () => {
    await missionControl.selectTab('gps-timing');
    await expectSimText(page.locator('#gpsdo-lock-badge'), 'LOCKED', 15000);
    expect(Math.abs(await readOffsetUs())).toBeLessThan(0.5);
    await simAdvance(page, 3000);
    await answerSystemQuiz(page, '+0.0 us - the GNSS timing solution');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Timing Baseline');
  });

  test('[rx-chain-ready] retunes the receiver and frames a 60 MHz span on 1414', async () => {
    await setRxModemFrequency(page, missionControl, 1414);
    await fillAndChange(page, '#sa-center-freq', '1414');
    await fillAndChange(page, '#sa-span', '60');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Set Up the Receiver for SAR-1');
  });

  test('[preposition-for-aos] parks the tracker on the rise azimuth', async () => {
    // Parked az 5 / el 3; the rise is az 6 / el 5 (tolerance 3 deg).
    await parkAntenna(page, missionControl, { az: 5, el: 3 }, { az: 6, el: 5 });
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Pre-position for AOS', 60000);
  });

  test('[spot-the-walk] the delta-T walks past 20 us while the constellation stays healthy', async () => {
    // Cross the spoofStartS=480 threshold; 2 us/s puts the read past 20 us within seconds.
    await advanceMissionClockToUtc(page, '2027-04-19T05:08:30Z');
    await missionControl.selectTab('gps-timing');
    await advanceUntil(page, async () => (await readOffsetUs()) > 20, { maxMs: 30000, message: 'readOffsetUs' });
    expect(await readOffsetUs()).toBeGreaterThan(20);
    await expect(page.locator('#gpsdo-gnss-badge')).toHaveText(/\d+ SATS/);
    await expect(page.locator('#gpsdo-satellite-count')).not.toHaveText('0');
    await answerSystemQuiz(page, 'A full satellite count and LOCKED');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Spot the Walk');
  });

  test('[cross-check-sh02] Shetland reads zero under the same sky', async () => {
    await missionControl.selectGroundStation('SH-02');
    await missionControl.selectTab('gps-timing');
    await expect(page.locator('#gpsdo-gnss-badge')).toHaveText(/\d+ SATS/, { timeout: 15000 });
    expect(Math.abs(await readOffsetUs())).toBeLessThan(0.5);
    await simAdvance(page, 3000);
    await answerSystemQuiz(page, '+0.0 us - same sky, no walk');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Cross-Check Shetland');
  });

  test('[look-at-the-unit] reads GPSDO A at Rack 1: locked, no alarm', async () => {
    // SH-02 is still selected on the console; the rooms are GW-01's all the same
    await standUp(page);
    const readout = await readUnit(page, 'GPS reference', { until: () => waitForQuizToAppear(page) });
    await expect(readout).toContainText('Locked lamp lit');
    await expect(readout).toContainText('alarm lamp off');
    await expect(readout).toContainText('Holdover lamp off');
    await answerSystemQuiz(page, 'Locked and stable, no alarm');
    await sitDown(page);
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Look at the Unit');
  });

  test('[call-the-lie] reads the offset and the constellation on GW-01 and calls the spoof', async () => {
    await missionControl.selectGroundStation('GW-01');
    await missionControl.selectTab('gps-timing');
    await advanceUntil(page, async () => (await readOffsetUs()) > 20, { maxMs: 15000, message: 'readOffsetUs' });
    expect(await readOffsetUs()).toBeGreaterThan(20);
    await simAdvance(page, 3000);
    await answerDecision(page, 'GNSS spoof - the constellation is healthy and the time is walking', ['Offset read on GPS Timing', 'Constellation read on GPS Timing']);
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Call the Lie');
  });

  test('[go-to-holdover] takes the GNSS switch down and the offset freezes', async () => {
    await missionControl.selectTab('gps-timing');
    await setSwitch(page, '#gpsdo-gnss-switch', false);
    await expectSimText(page.locator('#gpsdo-holdover-badge').first(), 'ACTIVE', 10000);

    // Frozen: sample twice across several seconds of the spoofer still being up.
    const before = await readOffsetUs();
    await simAdvance(page, 5000);
    expect(Math.abs((await readOffsetUs()) - before)).toBeLessThan(0.5);

    await answerSystemQuiz(page, 'It froze the reference where the lie had walked it');
    await dismissDialogIfPresent(page);
    await closeWorkingDocumentIfOpen(page);
    // Keep the required 20-second hold on simulation ticks.
    await waitForObjectiveComplete(missionControl, 'Stop Trusting GNSS', 60000);
  });

  test('[acquire-sar1] program-tracks SAR-1 and observes the beacon', async () => {
    await advanceMissionClockToUtc(page, '2027-04-19T05:22:40Z');
    await programTrack(page, missionControl, '61701');
    await missionControl.selectTab('rx-analysis');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Acquire MERIDIAN-SAR-1', 60000);
  });

  test('[decode-on-holdover] locks SAR-1 with the reference free-running', async () => {
    await advanceMissionClockToUtc(page, '2027-04-19T05:25:00Z');
    await missionControl.selectTab('rx-analysis');
    await simAdvance(page, 4000);
    await answerSystemQuiz(page, 'The modem needs a stable 10 MHz, not a true one');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Decode on the Oscillator', 60000);
  });

  test('[report-the-attack] flags the timestamp-skew entry and reports in progress', async () => {
    await missionControl.selectTab('security-console');
    await domClick(page, 'button[data-event-id="evt-ts-skew"]');
    await answerSystemQuiz(page, 'Time of onset, the delta-T reading and its rate');
    await dismissDialogIfPresent(page);
    await closeWorkingDocumentIfOpen(page);
    await waitForObjectiveComplete(missionControl, 'Report It');
  });

  test('[probe-the-sky] GNSS back up: the offset resumes walking, switch back down', async () => {
    // Probe the Sky opens once SAR-1 has set (LOS 05:30:18); jump just past it
    await advanceMissionClockToUtc(page, '2027-04-19T05:30:40Z');
    await missionControl.selectTab('gps-timing');
    const frozen = await readOffsetUs();
    await setSwitch(page, '#gpsdo-gnss-switch', true);
    await expectSimText(page.locator('#gpsdo-lock-badge'), 'LOCKED', 15000);

    // Spoofer still up: the walk resumes from where it froze.
    await advanceUntil(page, async () => (await readOffsetUs()) > frozen + 2, { maxMs: 20000, message: 'readOffsetUs' });
    expect(await readOffsetUs()).toBeGreaterThan(frozen + 2);
    await simAdvance(page, 2000);
    await answerDecision(page, 'Still walking - the spoofer is up', ['GNSS re-selected', 'Offset read with GNSS selected']);
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Probe the Sky');

    await setSwitch(page, '#gpsdo-gnss-switch', false);
    await expectSimText(page.locator('#gpsdo-holdover-badge').first(), 'ACTIVE', 10000);
  });

  test('[all-clear] second probe after the spoof ends: the offset holds still on GNSS, leave it up', async () => {
    // The spoof ends 150 s after this objective opens (end-anchored, phase 19.0a)
    await advanceMissionClockBy(page, 160);
    await missionControl.selectTab('gps-timing');
    const frozen = await readOffsetUs();
    await setSwitch(page, '#gpsdo-gnss-switch', true);
    await expectSimText(page.locator('#gpsdo-lock-badge'), 'LOCKED', 15000);
    await expect(page.locator('#gpsdo-gnss-badge')).toHaveText(/\d+ SATS/, { timeout: 15000 });

    // Spoofer gone: still, with the receiver listening.
    await simAdvance(page, 5000);
    expect(Math.abs((await readOffsetUs()) - frozen)).toBeLessThan(0.5);

    await answerSystemQuiz(page, 'The delta-T stopped moving with GNSS re-selected');
    await dismissDialogIfPresent(page);
    await closeWorkingDocumentIfOpen(page);
    await waitForObjectiveComplete(missionControl, 'Ride It Out, Then Come Back', 60000);
  });

  test('[acquire-sar2] retunes and retargets for SAR-2', async () => {
    await setRxModemFrequency(page, missionControl, 1370);
    await programTrack(page, missionControl, '61702');
    await advanceMissionClockToUtc(page, '2027-04-19T05:44:40Z');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Acquire MERIDIAN-SAR-2', 60000);

    // The trusted reference has set its time right
    await missionControl.selectTab('gps-timing');
    expect(await readOffsetUs()).toBe(0);
  });

  test('[decode-sar2] locks SAR-2 on true time', async () => {
    await missionControl.selectTab('rx-analysis');
    await advanceMissionClockToUtc(page, '2027-04-19T05:47:00Z');
    await simAdvance(page, 4000);
    await answerSystemQuiz(page, 'Their timestamps are true again');
    await dismissDialogIfPresent(page);
    await waitForObjectiveComplete(missionControl, 'Decode SAR-2 on True Time', 60000);
  });

  test('[close-and-debrief] writes the debrief line and completes', async () => {
    await closeWorkingDocumentIfOpen(page);
    await answerSystemQuiz(page, 'GNSS is an input, not the truth');
    await advanceUntil(page, () => page.locator('#level-complete-modal').isVisible(), { maxMs: 45000, message: 'Mission Complete modal' });
    await expect(page.locator('#level-complete-modal')).toBeVisible({ timeout: 45000 });
  });

  test('verifies mission complete', async () => {
    const levelCompleteModal = page.locator('#level-complete-modal');
    await expect(levelCompleteModal).toBeVisible();
    await expect(levelCompleteModal).toContainText(/Mission Complete|Scenario Complete/i);
  });
});
