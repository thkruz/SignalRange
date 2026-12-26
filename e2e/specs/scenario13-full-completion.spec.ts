import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, simAdvance } from '../utils/test-clock';

/**
 * Scenario 13 - "Thermal Anomaly": Reading the Trend.
 *
 * Mid-shift trend assessment on VT-01. BUC temperature climbing on the
 * TIDEMARK-1 carrier (62°C, +0.3°C/min). Pre-alarm. Operator must read
 * the trend, identify the root cause (excess BUC gain), pick a course of
 * action (de-rate), execute it (reduce BUC gain to 23 dB), and document.
 *
 * Objective types:
 * - 'quiz': Status-check quiz (Character.SYSTEM)
 * - 'select-station': Asset tree station selection (VT-01)
 * - 'click-tab': Tab navigation
 * - 'configure-buc-gain': Lower BUC gain via the TX Chain adjust input
 * - 'auto': Satisfied by simulation state once read on the tab for the
 *           5 s observation dwell
 */
type ObjectiveType = 'quiz' | 'select-station' | 'click-tab' | 'configure-buc-gain' | 'auto';

interface Scenario13Objective {
  id: string;
  title: string;
  type: ObjectiveType;
  correctAnswer?: string;
  tabId?: string;
  stationId?: string;
  bucGain?: number;
  /** Wait (ms) for the objective to complete after its action - for steps gated on a live reading */
  waitDoneMs?: number;
  /** Wait (ms) for a quiz gated on a live reading to open (default 30 s) */
  quizTimeoutMs?: number;
  /**
   * Reads the panel the quiz is about and asserts the keyed option is what
   * the screen shows, before the answer is clicked: the answer comes from
   * the sim state, not from matching the option text
   */
  checkScreen?: (page: import('@playwright/test').Page) => Promise<void>;
}

/** First number in a visible readout (e.g. "62.3 °C", "+0.27 °C/min") */
async function readNumber(page: import('@playwright/test').Page, selector: string): Promise<number> {
  const text = (await page.locator(`${selector}:visible`).first().textContent()) ?? '';
  const match = /[-+]?\d+(?:\.\d+)?/u.exec(text);
  expect(match, `${selector} reads a number (got "${text}")`).not.toBeNull();
  return Number.parseFloat(match![0]);
}

const SCENARIO_13_OBJECTIVES: Scenario13Objective[] = [
  // ============================================================
  // MISSION PREPARATION
  // ============================================================
  {
    id: 'review-mission-brief',
    title: 'Review Shift Brief',
    type: 'quiz',
    correctAnswer: 'Yes - moving to VT-01 to read the equipment.',
  },

  // ============================================================
  // PHASE 1: OBSERVATION
  // ============================================================
  {
    id: 'select-vermont-station',
    title: 'Open VT-01',
    type: 'select-station',
    stationId: 'VT-01',
  },
  {
    id: 'confirm-no-active-alarm-tab',
    title: 'Open Dashboard',
    type: 'click-tab',
    tabId: 'dashboard',
  },
  {
    id: 'confirm-no-active-alarm',
    title: 'Confirm Pre-Alarm State',
    type: 'quiz',
    correctAnswer: 'Pre-alarm - you have time to choose a deliberate action instead of a reflexive one',
  },
  {
    id: 'open-tx-chain',
    title: 'Open the TX Chain',
    type: 'click-tab',
    tabId: 'tx-chain',
  },
  {
    id: 'read-buc-temp-trend',
    title: 'Read the Temperature Trend',
    type: 'quiz',
    correctAnswer: 'In about half an hour (25-35 minutes) if nothing changes',
    // (70 - Temp) / Trend (1 min), as the player works it off the panel
    checkScreen: async (page) => {
      const temperature = await readNumber(page, '#buc-temperature-display');
      const trend = await readNumber(page, '#buc-temp-trend-display');
      expect(trend).toBeGreaterThan(0);
      const minutesToTrip = (70 - temperature) / trend;
      expect(minutesToTrip).toBeGreaterThanOrEqual(25);
      expect(minutesToTrip).toBeLessThanOrEqual(35);
    },
  },
  {
    id: 'check-current-draw',
    title: 'Cross-Check Current Draw',
    type: 'quiz',
    correctAnswer: 'BUC is dissipating more power as heat - consistent with the thermal rise, not a separate fault',
  },
  {
    id: 'cross-check-spectrum-tab',
    title: 'Open RX Analysis',
    type: 'click-tab',
    tabId: 'rx-analysis',
  },
  {
    id: 'cross-check-spectrum',
    title: 'Rule Out an RX-Side Fault',
    // Phase 27 Q3: the receive-side read is a quiz on what RX Analysis shows
    type: 'quiz',
    correctAnswer: 'Beacon steady on the analyzer, RX modem locked at about 14 dB C/N - the receive chain is clean',
    checkScreen: async (page) => {
      const rawCn = await readNumber(page, '#cn-raw-display');
      expect(rawCn).toBeGreaterThan(12.5);
      expect(rawCn).toBeLessThan(15.5);
    },
  },
  {
    id: 'record-baseline-readings',
    title: 'Record Baseline Readings',
    type: 'quiz',
    correctAnswer: 'Time, BUC temperature, BUC current, BUC gain, HPA backoff - the next operator can rebuild the curve',
  },

  // ============================================================
  // PHASE 2: DIAGNOSIS & JUDGMENT
  // ============================================================
  {
    id: 'identify-root-cause',
    title: 'Name the Root Cause',
    type: 'quiz',
    correctAnswer: 'Excess gain on a weak fan - 10 dB over the operating value adds heat the degraded fan cannot shed',
  },
  {
    id: 'evaluate-options',
    title: 'Choose a Course of Action',
    type: 'quiz',
    correctAnswer: 'De-rate now - cut BUC gain ~10 dB, watch the trend reverse, book a swap for the next window',
  },
  {
    id: 'confirm-action-plan',
    title: 'Confirm the Sequence',
    type: 'quiz',
    correctAnswer: 'Lower BUC gain ~10 dB, check the HPA is still linear, check the carrier, then watch the temperature curve',
  },

  // ============================================================
  // PHASE 3: EXECUTION
  // ============================================================
  {
    id: 'reduce-buc-gain-tab',
    title: 'Open the TX Chain',
    type: 'click-tab',
    tabId: 'tx-chain',
  },
  {
    id: 'reduce-buc-gain',
    title: 'De-Rate the BUC',
    type: 'configure-buc-gain',
    bucGain: 23,
  },
  {
    id: 'verify-hpa-headroom',
    title: 'Verify HPA Still Linear',
    // Phase 27 Q3: the linearity rows latch on TX Chain, then the panel read
    type: 'quiz',
    correctAnswer: 'BUC output about 16 dBm, P1dB margin about 12 dB; HPA output still 52 dBm at 8 dB back-off, Overdrive Normal',
    checkScreen: async (page) => {
      expect(Math.abs((await readNumber(page, '#buc-output-power-display')) - 16)).toBeLessThan(1);
      expect(Math.abs((await readNumber(page, '#buc-p1db-margin-display')) - 12)).toBeLessThan(1);
      expect(Math.abs((await readNumber(page, '#hpa-output-power-display')) - 52)).toBeLessThan(0.6);
    },
  },
  {
    id: 'verify-trend-stabilizing',
    title: 'Confirm the Trend Is Bending',
    type: 'quiz',
    correctAnswer: 'Watch a few minutes: current falls at once, Trend (1 min) turns negative, temperature passes 61°C',
    // The quiz opens once the BUC reads below 61 degC on TX Chain: real
    // cooling after the de-rate (about 3 min of sim time)
    quizTimeoutMs: 300000,
    waitDoneMs: 60000,
    checkScreen: async (page) => {
      // The quiz opens on the sim value; the DOM readouts sync periodically and round to 0.1, so poll them
      // (the objective condition is raw < 61, the display can still read "61.0" for a moment)
      // All three readouts are read in one evaluation, so they describe one moment
      await advanceUntil(
        page,
        () =>
          page.evaluate(() => {
            const read = (selector: string): number | null => {
              const el = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((e) => e.offsetParent !== null);
              const match = /[-+]?\d+(?:\.\d+)?/u.exec(el?.textContent ?? '');
              return match ? Number.parseFloat(match[0]) : null;
            };
            const current = read('#buc-current-display');
            const temperature = read('#buc-temperature-display');
            const trend = read('#buc-temp-trend-display');
            return current !== null && temperature !== null && trend !== null && current < 3.2 && temperature < 61 && trend < 0;
          }),
        { maxMs: 15000, message: 'BUC current < 3.2, temperature < 61 and trend < 0 at the same moment' }
      );
    },
  },

  // ============================================================
  // PHASE 4: SCHEDULE & DOCUMENT
  // ============================================================
  {
    id: 'schedule-maintenance-ticket',
    title: 'Open the Maintenance Ticket',
    type: 'quiz',
    correctAnswer: 'Trend record, cooling-fault warning, de-rate action taken, gain and backoff settings, swap for the next planned window',
  },
  {
    id: 'final-dashboard-sweep-tab',
    title: 'Open Dashboard',
    type: 'click-tab',
    tabId: 'dashboard',
  },
  {
    id: 'final-dashboard-sweep',
    title: 'Final Dashboard Sweep',
    type: 'quiz',
    correctAnswer: 'Only the BUC cooling-fault warning, BUC de-rated, carrier nominal, swap ticket open for the next planned window',
  },
  {
    id: 'log-shift-summary',
    title: 'Log the Shift Entry',
    type: 'quiz',
    correctAnswer: '1003 - VT-01 BUC thermal trend (57->62°C, fan degraded) addressed by 10 dB gain de-rate. Trend reversing, swap ticket open, carrier nominal.',
  },
];

// ============================================================
// Helper Functions
// ============================================================

/** Wait until the objective reports complete, via the debugObjective dev hook. */
async function waitForObjectiveDone(page: import('@playwright/test').Page, objectiveId: string, timeout: number): Promise<void> {
  await advanceUntil(
    page,
    () =>
      page.evaluate((id) => {
        const hook = (window as unknown as { debugObjective?: (id: string) => { isCompleted?: boolean } }).debugObjective;
        return typeof hook === 'function' && hook(id)?.isCompleted === true;
      }, objectiveId),
    { maxMs: timeout, stepMs: 500, message: objectiveId }
  );
}

/**
 * Configure BUC gain via the TX Chain adjust control.
 * TX Chain tab must be active before calling this.
 */
async function configureBucGain(page: import('@playwright/test').Page, gain: number): Promise<void> {
  const gainInput = page.locator('#buc-gain');
  await expect(gainInput).toBeVisible({ timeout: 5000 });
  await gainInput.fill(gain.toString());
  await gainInput.press('Tab');
  await simAdvance(page, 100);

  const applyBtn = page.locator('#buc-apply-btn');
  await expect(applyBtn).toBeVisible({ timeout: 5000 });
  await applyBtn.click();

  // Let the simulator propagate the gain change through to HPA drive
  // (reduces overdrive, drops output power, allows HPA backoff to recover)
  await simAdvance(page, 2000);
}

/**
 * Execute an objective based on its type.
 */
async function executeObjective(page: import('@playwright/test').Page, missionControlPage: MissionControlPage, objective: Scenario13Objective): Promise<void> {
  switch (objective.type) {
    case 'quiz':
      await waitForQuizToAppear(page, objective.quizTimeoutMs);
      await objective.checkScreen?.(page);
      await answerQuizByText(page, objective.correctAnswer!);
      break;

    case 'select-station':
      await missionControlPage.selectGroundStation(objective.stationId || 'VT-01');
      break;

    case 'click-tab':
      await missionControlPage.selectTab(objective.tabId!);
      // Observation-gated conditions latch only after the default dwell on
      // the tab (DEFAULT_OBSERVATION_DWELL_SECONDS); leaving at once would
      // reset the read and strand the objective.
      await simAdvance(page, 3000);
      break;

    case 'configure-buc-gain':
      await configureBucGain(page, objective.bucGain!);
      break;

    case 'auto':
      // Satisfied by simulation state once read on the tab (5 s dwell)
      await waitForObjectiveDone(page, objective.id, 20000);
      break;
  }

  if (objective.waitDoneMs) {
    await waitForObjectiveDone(page, objective.id, objective.waitDoneMs);
  }

  await dismissDialogIfPresent(page);
}

// ============================================================
// Test Suite
// ============================================================

test.describe('Scenario 13 Full Completion', () => {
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

    // Navigate directly (bypasses prerequisite check on S12)
    await missionControlPage.gotoScenario('nats', 'nats-scenario13');
    await waitForSimulationReady(page);

    await missionControlPage.dismissDialogIfPresent();

    await missionControlPage.openMissionBrief();
    await missionControlPage.closeMissionBrief();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test.beforeEach(async () => {
    test.setTimeout(60000);
  });

  // verify-trend-stabilizing waits out real BUC cooling
  const longestWaitMs = Math.max(...SCENARIO_13_OBJECTIVES.map((o) => (o.waitDoneMs ?? 0) + (o.quizTimeoutMs ?? 0)));

  for (const objective of SCENARIO_13_OBJECTIVES) {
    test(`[${objective.id}] ${objective.title}`, async () => {
      if (objective.waitDoneMs || objective.quizTimeoutMs) {
        test.setTimeout(60000 + longestWaitMs);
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
