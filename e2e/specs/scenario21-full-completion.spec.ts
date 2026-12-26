import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, simAdvance } from '../utils/test-clock';

/**
 * Scenario 21 - "Hostile RF": Suspected Intentional Interference.
 *
 * A duty-cycled jammer (InterferenceManager) is injected at the TM-2
 * transponder and relayed to ME-02. The operator characterizes the signature,
 * discriminates jamming from accident, verifies the data layer is intact
 * (RF denial, not intrusion), applies a notch filter, confirms the carrier
 * survives, and builds the regulator package.
 *
 * The analyzer starts parked on the TM-2 beacon (1070 MHz / 2 MHz), so the
 * spectrum step retunes it to the carrier (1458 / 40 MHz). ME-02's own uplink
 * is on TM-2 (Phase 27: the carrier the RX modem locks to is ME-02's own).
 *
 * The intermittent jammer provides the authentic signature for the player;
 * objective completion hinges on the discrimination quizzes, the data-layer
 * crypto checks (ACTIVE/Valid by default), the notch filter, and a
 * post-notch receiver-lock check (the carrier is ~15 dB above the jammer).
 */
type ObjectiveType = 'quiz' | 'select-station' | 'click-tab' | 'configure-speca' | 'configure-notch' | 'auto';

interface Scenario21Objective {
  id: string;
  title: string;
  type: ObjectiveType;
  correctAnswer?: string;
  tabId?: string;
  stationId?: string;
  specaConfig?: { centerFrequencyMhz: number; spanMhz: number };
  notchConfig?: { centerFrequency: number; bandwidth: number; depth: number; notchIndex: number };
  autoWaitSeconds?: number;
  /** Quiz behind a timed hold: advance the clock this far (s) before the quiz may open */
  holdSeconds?: number;
}

const SCENARIO_21_OBJECTIVES: Scenario21Objective[] = [
  {
    id: 'review-mission-brief',
    title: 'Review the Interference Flag',
    type: 'quiz',
    correctAnswer: 'As an interference incident: characterize, tell jamming from accident, mitigate, document, check the data layer',
  },
  {
    id: 'select-maine-station',
    title: 'Open ME-02',
    type: 'select-station',
    stationId: 'ME-02',
  },

  // PHASE 1: CHARACTERIZE
  {
    id: 'open-spectrum-tab',
    title: 'Open RX Analysis',
    type: 'click-tab',
    tabId: 'rx-analysis',
  },
  {
    id: 'open-spectrum',
    title: 'Observe the Interference',
    type: 'configure-speca',
    specaConfig: { centerFrequencyMhz: 1458, spanMhz: 40 },
  },
  {
    id: 'duty-cycle-quiz',
    title: 'Characterize the Duty Cycle',
    type: 'quiz',
    // Phase 29 D11: the quiz opens after a 150 s hold on RX Analysis (one full cycle)
    holdSeconds: 155,
    correctAnswer: 'About 90 s on, 60 s off, repeating - a regular minute-scale cadence: toward a switch, not an accident',
  },
  {
    id: 'transponder-vs-local-quiz',
    title: 'Transponder or Local?',
    type: 'quiz',
    correctAnswer: 'It is in the UPLINK - the satellite relays it to both sites, so the source is transmitting at the bird, not local to Maine',
  },
  {
    id: 'signature-shape-quiz',
    title: 'Signature vs the Database',
    type: 'quiz',
    correctAnswer: "It matches nothing benign: a featureless ~6 MHz noise band on our carrier's top edge is neither a neighbor's carrier nor a modulated uplink",
  },

  // PHASE 2: DENIAL VS INTRUSION
  {
    id: 'denial-vs-intrusion-quiz',
    title: 'Denial or Intrusion?',
    type: 'quiz',
    correctAnswer: 'A DENIAL attack on the RF layer - it blocks the signal but never touches data, crypto, or keys; intrusion escalates differently',
  },
  {
    id: 'verify-data-layer',
    title: 'Verify the Data Layer',
    type: 'auto',
    // Crypto/key reads latch after a 5 s observation dwell on RX Analysis
    autoWaitSeconds: 7,
  },
  {
    id: 'data-layer-meaning-quiz',
    title: 'What Intact Crypto Proves',
    type: 'quiz',
    correctAnswer: 'Confirms RF denial only - degraded, not breached; a crypto change or invalid keys mid-incident flips it to a security incident',
  },

  // PHASE 3: MITIGATION
  {
    id: 'mitigation-choice-quiz',
    title: 'Choose Mitigation',
    type: 'quiz',
    correctAnswer: 'Notch filter on the interferer band - excise its energy for a little SNR in that slice; reversible and customer-preserving',
  },
  {
    id: 'configure-notch',
    title: 'Apply the Notch Filter',
    type: 'configure-notch',
    notchConfig: { centerFrequency: 1470, bandwidth: 8, depth: 30, notchIndex: 0 },
  },
  {
    id: 'verify-carrier-survives',
    title: 'Confirm the Customer Survives',
    // Phase 27 Q3: the lock row latches on RX Analysis, then the C/N read
    type: 'quiz',
    correctAnswer: 'Locked at about 9 dB C/N, up from about 6 dB unnotched; about 12 dB in the off periods',
  },
  {
    id: 'no-burn-through-quiz',
    title: 'Why Not Fight Back',
    type: 'quiz',
    correctAnswer: 'It breaks coordination and degrades every neighbor on the transponder - a power war escalates the incident and still loses',
  },

  // PHASE 4: COORDINATE AND REPORT
  {
    id: 'regulator-package-quiz',
    title: 'Build the Regulator Package',
    type: 'quiz',
    correctAnswer: 'Victim and interferer parameters (freq, BW, duty cycle), spectrum captures, cross-station confirmation, impact - all timestamped',
  },
  {
    id: 'attribution-restraint-quiz',
    title: 'Conclude Carefully',
    type: 'quiz',
    correctAnswer: '"Signature consistent with deliberate uplink interference" - confidence-bounded; attribution is for the regulator, not us',
  },
  {
    id: 'log-incident',
    title: 'Log the Incident',
    type: 'quiz',
    correctAnswer: 'TM-2 TP-1 interference: noise ~1470 MHz IF, 90s/60s duty, uplink-confirmed (Maine + Halifax); crypto intact - RF denial, notched',
  },
];

// ============================================================
// Helper Functions
// ============================================================

async function configureSpeca(page: import('@playwright/test').Page, config: { centerFrequencyMhz: number; spanMhz: number }): Promise<void> {
  const centerFreqInput = page.locator('#sa-center-freq');
  await expect(centerFreqInput).toBeVisible({ timeout: 5000 });
  await centerFreqInput.fill(config.centerFrequencyMhz.toString());
  await centerFreqInput.press('Tab');
  await simAdvance(page, 150);

  const spanInput = page.locator('#sa-span');
  if (await spanInput.isVisible({ timeout: 1000 }).catch(() => false)) {
    await spanInput.fill(config.spanMhz.toString());
    await spanInput.press('Tab');
    await simAdvance(page, 150);
  }
  await simAdvance(page, 300);
}

async function configureNotchFilter(
  page: import('@playwright/test').Page,
  config: { centerFrequency: number; bandwidth: number; depth: number; notchIndex: number }
): Promise<void> {
  const prefix = `notch-${config.notchIndex}`;

  const powerSwitch = page.locator('#notch-power');
  await expect(powerSwitch).toBeVisible({ timeout: 5000 });
  if (!(await powerSwitch.isChecked())) {
    await powerSwitch.click();
    await expect(powerSwitch).toBeChecked();
    await simAdvance(page, 300);
  }

  const enableSwitch = page.locator(`#${prefix}-enabled`);
  await expect(enableSwitch).toBeVisible();
  if (!(await enableSwitch.isChecked())) {
    await enableSwitch.click();
    await expect(enableSwitch).toBeChecked();
    await simAdvance(page, 200);
  }

  const freqInput = page.locator(`#${prefix}-freq`);
  await expect(freqInput).toBeVisible();
  await freqInput.fill(config.centerFrequency.toString());
  await freqInput.press('Tab');
  await simAdvance(page, 100);

  const bwInput = page.locator(`#${prefix}-bw`);
  await expect(bwInput).toBeVisible();
  await bwInput.fill(config.bandwidth.toString());
  await bwInput.press('Tab');
  await simAdvance(page, 100);

  const depthInput = page.locator(`#${prefix}-depth`);
  await expect(depthInput).toBeVisible();
  await depthInput.fill(config.depth.toString());
  await depthInput.press('Tab');
  await simAdvance(page, 100);

  // Apply if there's an apply button
  const applyBtn = page.locator('#notch-apply-btn');
  if (await applyBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
    await applyBtn.click();
    await simAdvance(page, 300);
  }
  await simAdvance(page, 500);
}

async function executeObjective(page: import('@playwright/test').Page, missionControlPage: MissionControlPage, objective: Scenario21Objective): Promise<void> {
  switch (objective.type) {
    case 'quiz':
      if (objective.holdSeconds) {
        // The hold row must tick on the tab first; the quiz is not offered yet
        await simAdvance(page, 2000);
        await expect(page.locator('#quiz-modal, .quiz-box')).toBeHidden();
        // The indicator hides by opacity (no .show class), which Playwright still counts as visible
        await expect(page.locator('.pending-quiz-indicator.show')).toHaveCount(0);
        // Drive the real hold through fixed steps. A clock jump would miss its evaluations.
        test.setTimeout((objective.holdSeconds + 90) * 1000);
        await simAdvance(page, 140000);
        await expect(page.locator('#quiz-modal, .quiz-box')).toBeHidden();
        await expect(page.locator('.pending-quiz-indicator.show')).toHaveCount(0);
        await simAdvance(page, objective.holdSeconds * 1000 - 140000);
      }
      await waitForQuizToAppear(page);
      await answerQuizByText(page, objective.correctAnswer!);
      break;

    case 'select-station':
      await missionControlPage.selectGroundStation(objective.stationId || 'ME-02');
      break;

    case 'click-tab':
      await missionControlPage.selectTab(objective.tabId!);
      // Observation-gated conditions latch only after the default dwell on
      // the tab (DEFAULT_OBSERVATION_DWELL_SECONDS); leaving at once would
      // reset the read and strand the objective.
      await simAdvance(page, 3000);
      break;

    case 'configure-speca':
      await configureSpeca(page, objective.specaConfig!);
      break;

    case 'configure-notch':
      await configureNotchFilter(page, objective.notchConfig!);
      break;

    case 'auto':
      // Wait for the objective itself (observation dwells latch on the tab)
      await advanceUntil(
        page,
        () =>
          page.evaluate((id) => {
            const hook = (window as unknown as { debugObjective?: (id: string) => { isCompleted?: boolean } }).debugObjective;
            return typeof hook === 'function' && hook(id)?.isCompleted === true;
          }, objective.id),
        { maxMs: Math.max(20, objective.autoWaitSeconds ?? 5) * 1000, message: objective.id }
      );
      break;
  }

  await dismissDialogIfPresent(page);
}

// ============================================================
// Test Suite
// ============================================================

test.describe('Scenario 21 Full Completion', () => {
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

    await missionControlPage.gotoScenario('nats', 'nats-scenario21');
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

  for (const objective of SCENARIO_21_OBJECTIVES) {
    test(`[${objective.id}] ${objective.title}`, async () => {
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
