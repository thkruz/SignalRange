import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { readUnit, sitDown, standUp } from '../utils/room-helpers';
import { answerQuizByText, closeOpsLog, dismissDialogIfPresent, finishReading, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, simAdvance } from '../utils/test-clock';

/**
 * Scenario 23 - "Emergency Bypass": Manual Operations During Automation Failure.
 *
 * The ACU automation controller is faulted (isAcuAutomationFaulted) - program-track,
 * step-track, and move-to-target are disabled in the UI. The dish is parked on
 * TIDEMARK-1. The operator commits to MANUAL, proves pointing on the beacon
 * (the only trustworthy source), holds the link, and coordinates the repair.
 * The analyzer starts on the carrier view (1532 MHz / 50 MHz), so the beacon
 * step is a real retune. The log step needs a typed Ops Log entry.
 *
 * Spec also asserts the ACU-fault UI gating: program-track button disabled,
 * MANUAL button still usable.
 */
type ObjectiveType = 'quiz' | 'select-station' | 'click-tab' | 'set-manual-mode' | 'configure-speca' | 'verify-acu-gating' | 'ops-log' | 'read-acu' | 'auto';

interface Scenario23Objective {
  id: string;
  title: string;
  type: ObjectiveType;
  correctAnswer?: string;
  tabId?: string;
  stationId?: string;
  centerFrequencyMhz?: number;
  autoWaitSeconds?: number;
  logText?: string;
  /** For quiz: how long to wait for it (rows listed before it must hold first) */
  quizWaitMs?: number;
}

const SCENARIO_23_OBJECTIVES: Scenario23Objective[] = [
  {
    id: 'review-mission-brief',
    title: 'Review the Fault',
    type: 'quiz',
    correctAnswer: 'Broken: program-track, step-track, move-to-target, lock logic. Working: servos, manual mode, the RF chain - you have to fly it',
  },
  {
    id: 'select-vermont-station',
    title: 'Open VT-01',
    type: 'select-station',
    stationId: 'VT-01',
  },

  // PHASE 1: ASSESS
  {
    id: 'confirm-fault-dashboard-tab',
    title: 'Open Dashboard',
    type: 'click-tab',
    tabId: 'dashboard',
  },
  {
    id: 'confirm-fault-dashboard',
    title: 'Confirm the Automation Fault',
    type: 'quiz',
    correctAnswer: 'Current position (Az 153.1 / El 35.1 on TM-1) and that the carrier is still locked - the dish is ON the bird',
  },
  {
    id: 'what-automation-did-quiz',
    title: 'What the Automation Was Doing',
    type: 'quiz',
    correctAnswer: 'Compute pointing (from the prediction sheet), drive the axes by hand, and judge lock from the spectrum - not the ACU indicator',
  },
  {
    id: 'no-reboot-quiz',
    title: 'Why Not Reboot It',
    type: 'quiz',
    correctAnswer: 'A reboot risks a bad axis calibration and wipes the crash state IT needs - manual keeps the link up and the evidence intact',
  },

  // PHASE 2: COMMIT TO MANUAL (+ UI gating assertion)
  {
    id: 'switch-to-manual-tab',
    title: 'Open ACU Control',
    type: 'click-tab',
    tabId: 'acu-control',
  },
  {
    id: 'verify-acu-gating',
    title: 'ACU gating: program-track disabled, manual usable',
    type: 'verify-acu-gating',
  },
  {
    id: 'switch-to-manual',
    title: 'Switch to Manual Control',
    type: 'set-manual-mode',
  },
  {
    id: 'manual-deliberate-quiz',
    title: 'Why Deliberate Manual',
    type: 'quiz',
    correctAnswer: 'In program-track the panel implies a loop is flying the dish when none is - manual makes YOU the controller, explicitly',
  },

  // PHASE 3: PROVE THE LINK
  {
    id: 'prove-beacon-tab',
    title: 'Open RX Analysis',
    type: 'click-tab',
    tabId: 'rx-analysis',
  },
  {
    id: 'prove-beacon',
    title: 'Prove Pointing on the Beacon',
    type: 'configure-speca',
    centerFrequencyMhz: 1074.5,
  },
  {
    id: 'prove-carrier',
    title: 'Prove the Carrier',
    // Phase 27 Q3: the lock / C/N rows latch, then the read quiz
    type: 'quiz',
    correctAnswer: 'Locked, C/N about 14 dB - the same healthy link the automation left behind',
  },
  {
    id: 'instruments-not-feel-quiz',
    title: 'Fly Instruments, Not Feel',
    type: 'quiz',
    correctAnswer: 'The beacon at 1074.5 MHz on the spectrum and receiver lock - the RF truth, independent of the dead ACU automation',
  },

  // PHASE 4: HOLD AND COORDINATE
  {
    id: 'sustained-manual-hold',
    title: 'Hold Under Manual Control',
    // The quiz follows the 30 s carrier hold on RX Analysis
    type: 'quiz',
    correctAnswer: 'Nothing worth a correction: beacon steady on the analyzer, modem locked at about 14 dB throughout',
    quizWaitMs: 75000,
  },
  {
    id: 'geo-feasibility-quiz',
    title: 'Why Manual Holds (This Time)',
    type: 'quiz',
    correctAnswer: "TIDEMARK-1 is a well-behaved GEO bird that barely moves, so a fixed point holds - NOT on AURORA-7's inclined figure-8",
  },
  {
    id: 'read-the-acu-panel',
    title: 'Read the ACU Front Panel',
    type: 'read-acu',
    correctAnswer: 'It is powered, it says AUTOMATION FAULT and MANUAL, and its position matches ACU Control',
  },
  {
    id: 'it-coordination-quiz',
    title: 'Coordinate the Repair',
    type: 'quiz',
    correctAnswer: 'Confirm the link is stable on manual, agree a window, then re-verify pointing on RF afterward - ready to fall back to manual',
  },
  {
    id: 'log-bypass',
    title: 'Log the Bypass',
    type: 'quiz',
    correctAnswer: 'ACU fault 1358 (NOC-2026-2231); to manual (time-stamped), TM-1 on sheet pointing, beacon + carrier checked on RF; not rebooted',
  },
  {
    id: 'log-bypass-typed',
    title: 'Log the Bypass: typed Ops Log entry',
    type: 'ops-log',
    logText: 'ACU fault 1358: to manual, TM-1 on sheet pointing, beacon + carrier verified on RF; ACU not rebooted',
  },
];

// ============================================================
// Helper Functions
// ============================================================

/** Select MANUAL via the tracking-mode button. */
async function setManualMode(page: import('@playwright/test').Page): Promise<void> {
  const manualBtn = page.locator('.btn-tracking[data-mode="manual"]');
  await expect(manualBtn).toBeVisible({ timeout: 5000 });
  await manualBtn.click();
  await simAdvance(page, 500);
}

/** Assert the ACU-fault UI gating. */
async function verifyAcuGating(page: import('@playwright/test').Page): Promise<void> {
  const programBtn = page.locator('.btn-tracking[data-mode="program-track"]');
  await expect(programBtn).toBeVisible({ timeout: 5000 });
  // Let the throttled sync apply the disabled state
  await simAdvance(page, 1500);
  await expect(programBtn).toBeDisabled();

  const manualBtn = page.locator('.btn-tracking[data-mode="manual"]');
  await expect(manualBtn).toBeEnabled();
}

async function configureSpeca(page: import('@playwright/test').Page, centerFrequencyMhz: number): Promise<void> {
  const centerFreqInput = page.locator('#sa-center-freq');
  await expect(centerFreqInput).toBeVisible({ timeout: 5000 });
  await centerFreqInput.fill(centerFrequencyMhz.toString());
  await centerFreqInput.press('Tab');
  await simAdvance(page, 200);

  // Narrow onto the CW beacon (input in MHz) so it stands clear of the floor
  const spanInput = page.locator('#sa-span');
  await expect(spanInput).toBeVisible({ timeout: 5000 });
  await spanInput.fill('0.01');
  await spanInput.press('Tab');
  await simAdvance(page, 500);
}

/**
 * Type an entry into the Operations Log (sidebar log icon) and close it.
 */
async function typeOpsLogEntry(page: import('@playwright/test').Page, text: string): Promise<void> {
  await page.locator('.ops-log-icon').first().click();
  const input = page.locator('#ops-log-manual-input');
  await expect(input).toBeVisible({ timeout: 5000 });
  await input.fill(text);
  await input.press('Enter');
  await expect(page.locator('#ops-log-entries')).toContainText(text.slice(0, 20), { timeout: 5000 });
  // Mission Complete closes the log itself when this entry finishes the scenario
  await closeOpsLog(page);
  await simAdvance(page, 300);
}

async function executeObjective(page: import('@playwright/test').Page, missionControlPage: MissionControlPage, objective: Scenario23Objective): Promise<void> {
  switch (objective.type) {
    case 'quiz':
      await waitForQuizToAppear(page, objective.quizWaitMs);
      await answerQuizByText(page, objective.correctAnswer!);
      break;

    case 'select-station':
      await missionControlPage.selectGroundStation(objective.stationId || 'VT-01');
      break;

    case 'click-tab':
      await missionControlPage.selectTab(objective.tabId!);
      await finishReading(page, objective.id);
      break;

    case 'set-manual-mode':
      await setManualMode(page);
      break;

    case 'verify-acu-gating':
      await verifyAcuGating(page);
      break;

    case 'configure-speca':
      await configureSpeca(page, objective.centerFrequencyMhz!);
      break;

    case 'ops-log':
      await typeOpsLogEntry(page, objective.logText!);
      break;

    case 'read-acu': {
      await standUp(page);
      const readout = await readUnit(page, 'Antenna control unit', { until: () => waitForQuizToAppear(page) });
      await expect(readout).toContainText('AUTOMATION FAULT');
      await answerQuizByText(page, objective.correctAnswer!);
      await sitDown(page);
      break;
    }

    case 'auto':
      await simAdvance(page, (objective.autoWaitSeconds ?? 5) * 1000);
      break;
  }

  await dismissDialogIfPresent(page);
}

// ============================================================
// Test Suite
// ============================================================

test.describe('Scenario 23 Full Completion', () => {
  test.describe.configure({ mode: 'serial' });

  let page: import('@playwright/test').Page;
  let missionControlPage: MissionControlPage;
  let context: import('@playwright/test').BrowserContext;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await context.newPage();

    await page.addInitScript(() => {
      (window as unknown as { AUTO_CLOSE_DIALOGS: boolean }).AUTO_CLOSE_DIALOGS = true;
      localStorage.clear();
      sessionStorage.clear();
    });

    missionControlPage = new MissionControlPage(page);

    await missionControlPage.gotoScenario('nats', 'nats-scenario23');
    await waitForSimulationReady(page);

    await missionControlPage.dismissDialogIfPresent();

    await missionControlPage.openMissionBrief();
    await missionControlPage.closeMissionBrief();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test.beforeEach(async () => {
    test.setTimeout(90000);
  });

  for (const objective of SCENARIO_23_OBJECTIVES) {
    test(`[${objective.id}] ${objective.title}`, async () => {
      if ((objective.quizWaitMs ?? 0) > 30000) {
        test.setTimeout(objective.quizWaitMs! + 60000);
      }
      await executeObjective(page, missionControlPage, objective);
    });
  }

  test('Mission Complete: Verify Level Complete Modal', async () => {
    const levelCompleteModal = page.locator('#level-complete-modal');
    await advanceUntil(page, () => levelCompleteModal.isVisible(), { maxMs: 30000, message: 'Mission Complete modal' });
    await expect(levelCompleteModal).toBeVisible({ timeout: 30000 });

    const modalTitle = levelCompleteModal.locator('.complete-modal__title');
    await expect(modalTitle).toContainText('Mission Complete');

    const totalScore = levelCompleteModal.locator('.total-value');
    await expect(totalScore).toBeVisible();

    const scoreText = await totalScore.textContent();
    const score = parseInt(scoreText || '0', 10);
    expect(score).toBeGreaterThan(0);
  });
});
