import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, simAdvance } from '../utils/test-clock';

/**
 * Scenario 15 - "Frequency Coordination": Inter-Operator Spectrum Etiquette.
 *
 * Qualified-operator coordination work. A partner teleport (RedSky) is about to
 * light up a V-pol carrier 2 MHz off our active SeaLink TIDEMARK-3 H-pol edge.
 * The player verifies guard band, raises HPA back-off from 5 dB (the latent
 * defect) to 10 dB to suppress IMD into RedSky's slot, confirms the customer
 * carrier survives, then sends the coordination confirmation back.
 *
 * Only one physical action: HPA back-off change. Everything else is SYSTEM
 * status-checks plus tab/station navigation and one spectrum-analyzer retune.
 *
 * Objective types:
 * - 'quiz': Status-check quiz (Character.SYSTEM)
 * - 'select-station': Asset tree station selection (VT-01)
 * - 'click-tab': Tab navigation
 * - 'configure-speca': Spectrum analyzer reconfiguration
 * - 'configure-hpa-backoff': HPA back-off slider/input
 * - 'auto': Auto-satisfied by simulation state (no user action needed)
 */
type ObjectiveType = 'quiz' | 'select-station' | 'click-tab' | 'configure-speca' | 'configure-hpa-backoff' | 'auto';

interface Scenario15Objective {
  id: string;
  title: string;
  type: ObjectiveType;
  correctAnswer?: string;
  tabId?: string;
  stationId?: string;
  hpaBackoff?: number;
  specaConfig?: {
    centerFrequency?: number; // MHz
    span?: number; // MHz
    minAmplitude?: number; // dBm
    maxAmplitude?: number; // dBm
    rbwAuto?: boolean;
  };
  /**
   * For panel-read quizzes: read the panel the quiz is about and return the
   * option to click (or assert the keyed one), so the answer comes from the
   * sim state on screen, not from matching the option text
   */
  answerFromScreen?: (page: import('@playwright/test').Page) => Promise<string>;
}

/** First number in a visible readout (e.g. "1015.0 MHz", "-33.0 dBc") */
async function readNumber(page: import('@playwright/test').Page, selector: string): Promise<number> {
  const text = (await page.locator(selector).first().textContent()) ?? '';
  const match = /[-+]?\d+(?:\.\d+)?/u.exec(text);
  expect(match, `${selector} reads a number (got "${text}")`).not.toBeNull();
  return Number.parseFloat(match![0]);
}

const SCENARIO_15_OBJECTIVES: Scenario15Objective[] = [
  // ============================================================
  // PHASE 1: MISSION PREP
  // ============================================================
  {
    id: 'review-mission-brief',
    title: 'Review Coordination Notice',
    type: 'quiz',
    correctAnswer: 'Brief reviewed. Notice acknowledged. Starting coordination check.',
  },
  {
    id: 'select-vermont-station',
    title: 'Open VT-01',
    type: 'select-station',
    stationId: 'VT-01',
  },

  // ============================================================
  // PHASE 2: PROCESS COORDINATION NOTICE
  // ============================================================
  {
    id: 'identify-partner-band',
    title: 'Identify RedSky Occupied Band',
    type: 'quiz',
    correctAnswer: '5957 - 5965 MHz',
  },
  {
    id: 'identify-our-band',
    title: 'Identify Our Occupied Band',
    type: 'quiz',
    correctAnswer: '5967 - 6003 MHz',
  },
  {
    id: 'compute-guard-band',
    title: 'Compute Guard Band',
    type: 'quiz',
    correctAnswer: '2 MHz',
  },
  {
    id: 'assess-guard-adequacy',
    title: 'Assess Guard Band Adequacy',
    type: 'quiz',
    correctAnswer: "Check that our TX chain has no spurs or IMD falling into RedSky's band",
  },

  // ============================================================
  // PHASE 3: INSPECT TX CONFIGURATION
  // ============================================================
  {
    id: 'open-tx-chain',
    title: 'Open TX Chain',
    type: 'click-tab',
    tabId: 'tx-chain',
  },
  {
    id: 'check-tx-modem-frequency',
    title: 'Verify TX Modem Configuration',
    type: 'quiz',
    // The options differ by the IF the modem shows (nats-r3-s15-F2): pick the
    // one that names what TX modem 1 reads, below the fold of TX Chain
    answerFromScreen: async (page) => {
      const field = page.locator('#tx-frequency-current');
      await field.scrollIntoViewIfNeeded();
      const ifMhz = Math.round(await readNumber(page, '#tx-frequency-current'));
      expect(ifMhz).toBe(1015);
      return `Modem reads ${ifMhz} MHz: 7000 - ${ifMhz} = ${7000 - ifMhz} MHz, the coordinated TP-1 center - carrier on the right slot`;
    },
  },
  {
    id: 'observe-current-hpa-backoff',
    title: 'Observe HPA Backoff',
    type: 'quiz',
    correctAnswer: 'Operating near saturation - third-order IMD will be high and spill several MHz past the carrier edges',
    answerFromScreen: async (page) => {
      await page.locator('#hpa-imd-display').scrollIntoViewIfNeeded();
      expect(Math.abs((await readNumber(page, '#hpa-obo-display')) - 5)).toBeLessThan(0.6);
      expect(Math.abs((await readNumber(page, '#hpa-imd-display')) + 33)).toBeLessThan(1.5);
      return 'Operating near saturation - third-order IMD will be high and spill several MHz past the carrier edges';
    },
  },
  {
    id: 'understand-imd-mechanism',
    title: 'Understand IMD Mechanism',
    type: 'quiz',
    correctAnswer: 'Amplifier nonlinearity mixes spectral components into intermodulation products just outside the carrier edges',
  },

  // ============================================================
  // PHASE 4: MITIGATION DECISION
  // ============================================================
  {
    id: 'evaluate-mitigation-options',
    title: 'Choose Mitigation',
    type: 'quiz',
    correctAnswer: 'Increase HPA backoff to 10 dB - suppresses IMD and keeps SeaLink up with no customer coordination',
  },

  // ============================================================
  // PHASE 5: APPLY MITIGATION
  // ============================================================
  {
    id: 'increase-hpa-backoff',
    title: 'Increase HPA Backoff to 10 dB',
    type: 'configure-hpa-backoff',
    hpaBackoff: 10,
  },
  {
    id: 'verify-hpa-still-online',
    title: 'Verify HPA Still Online',
    // Phase 27 Q3: the HPA rows latch on TX Chain, then the panel read
    type: 'quiz',
    correctAnswer: 'Output 50 dBm (100 W), back-off 10 dB, IM3 about -43 dBc, Overdrive Normal',
    answerFromScreen: async (page) => {
      expect(Math.abs((await readNumber(page, '#hpa-output-power-display')) - 50)).toBeLessThan(0.6);
      expect(Math.abs((await readNumber(page, '#hpa-obo-display')) - 10)).toBeLessThan(0.6);
      expect(Math.abs((await readNumber(page, '#hpa-imd-display')) + 43)).toBeLessThan(1.5);
      return 'Output 50 dBm (100 W), back-off 10 dB, IM3 about -43 dBc, Overdrive Normal';
    },
  },

  // ============================================================
  // PHASE 6: VERIFY ON SPECTRUM
  // ============================================================
  {
    id: 'open-rx-analysis',
    title: 'Open RX Analysis',
    type: 'click-tab',
    tabId: 'rx-analysis',
  },
  {
    id: 'tune-speca-to-downlink',
    title: 'Tune Spectrum to TIDEMARK-3 Downlink',
    type: 'configure-speca',
    specaConfig: {
      centerFrequency: 1490,
      span: 75,
      minAmplitude: -100,
      maxAmplitude: -30,
      rbwAuto: true,
    },
  },
  {
    id: 'confirm-carrier-still-nominal',
    title: 'Confirm Carrier Still Nominal',
    type: 'quiz',
    correctAnswer: 'Wideband carrier still present at slightly lower power - link healthy and IMD skirts below the adjacent noise floor',
  },
  {
    id: 'verify-receiver-locked',
    title: 'Verify Receiver Locked',
    type: 'auto',
  },

  // ============================================================
  // PHASE 7: COORDINATE BACK
  // ============================================================
  {
    id: 'confirm-spectrum-clean-for-partner',
    title: 'Draft Confirmation to RedSky',
    type: 'quiz',
    correctAnswer: 'Confirmed clear. TP-1 carrier 5967-6003 MHz H-pol, adjacent-channel emissions below your slot. Proceed 5961 MHz V-pol as scheduled.',
  },

  // ============================================================
  // PHASE 8: LOG
  // ============================================================
  {
    id: 'log-coordination-event',
    title: 'Log Coordination Event',
    type: 'quiz',
    correctAnswer: 'RedSky 0922 slot - notice confirmed. TP-1 HPA backoff raised 5 to 10 dB to suppress adjacent IMD. RedSky cleared for 5961 MHz V-pol, SeaLink nominal.',
  },
];

// ============================================================
// Helper Functions
// ============================================================

/**
 * Configure spectrum analyzer settings.
 * Element IDs: #sa-center-freq, #sa-span, #sa-min-amp, #sa-max-amp, #sa-rbw
 */
async function configureSpectrumAnalyzer(page: import('@playwright/test').Page, config: NonNullable<Scenario15Objective['specaConfig']>): Promise<void> {
  if (config.centerFrequency !== undefined) {
    const centerInput = page.locator('#sa-center-freq');
    await expect(centerInput).toBeVisible({ timeout: 5000 });
    await centerInput.fill(config.centerFrequency.toString());
    await centerInput.press('Tab');
    await simAdvance(page, 100);
  }

  if (config.span !== undefined) {
    const spanInput = page.locator('#sa-span');
    await expect(spanInput).toBeVisible({ timeout: 5000 });
    await spanInput.fill(config.span.toString());
    await spanInput.press('Tab');
    await simAdvance(page, 100);
  }

  if (config.minAmplitude !== undefined) {
    const minInput = page.locator('#sa-min-amp');
    if ((await minInput.count()) > 0 && (await minInput.isVisible())) {
      await minInput.fill(config.minAmplitude.toString());
      await minInput.press('Tab');
      await simAdvance(page, 100);
    }
  }

  if (config.maxAmplitude !== undefined) {
    const maxInput = page.locator('#sa-max-amp');
    if ((await maxInput.count()) > 0 && (await maxInput.isVisible())) {
      await maxInput.fill(config.maxAmplitude.toString());
      await maxInput.press('Tab');
      await simAdvance(page, 100);
    }
  }

  if (config.rbwAuto) {
    const rbwSelect = page.locator('#sa-rbw');
    await expect(rbwSelect).toBeVisible({ timeout: 5000 });
    await rbwSelect.selectOption({ label: 'Auto' });
    await simAdvance(page, 100);
  }

  await simAdvance(page, 300);
}

/**
 * Configure HPA back-off via input + Apply button.
 */
async function configureHpaBackoff(page: import('@playwright/test').Page, backoff: number): Promise<void> {
  const backoffInput = page.locator('#hpa-backoff');
  await expect(backoffInput).toBeVisible({ timeout: 5000 });
  await backoffInput.fill(backoff.toString());
  await backoffInput.press('Tab');
  await simAdvance(page, 100);

  const applyBtn = page.locator('#hpa-apply-btn');
  await expect(applyBtn).toBeVisible({ timeout: 5000 });
  await applyBtn.click();
  await simAdvance(page, 300);
}

/**
 * Execute an objective based on its type.
 */
async function executeObjective(page: import('@playwright/test').Page, missionControlPage: MissionControlPage, objective: Scenario15Objective): Promise<void> {
  switch (objective.type) {
    case 'quiz':
      // The TX IF read has a 5 s observation dwell before its quiz opens
      await waitForQuizToAppear(page);
      await answerQuizByText(page, objective.answerFromScreen ? await objective.answerFromScreen(page) : objective.correctAnswer!);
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

    case 'configure-speca':
      await configureSpectrumAnalyzer(page, objective.specaConfig!);
      break;

    case 'configure-hpa-backoff':
      await configureHpaBackoff(page, objective.hpaBackoff!);
      break;

    case 'auto':
      // verify-receiver-locked reads state that is already true, gated on a
      // 5 s observation dwell on the tab we are already on. Wait for the
      // objective itself.
      await advanceUntil(
        page,
        () =>
          page.evaluate((id) => {
            const hook = (window as unknown as { debugObjective?: (id: string) => { isCompleted?: boolean } }).debugObjective;
            return typeof hook === 'function' && hook(id)?.isCompleted === true;
          }, objective.id),
        { maxMs: 20000, stepMs: 500, message: objective.id }
      );
      break;
  }

  await dismissDialogIfPresent(page);
}

// ============================================================
// Test Suite
// ============================================================

test.describe('Scenario 15 Full Completion', () => {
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

    // Navigate directly (bypasses prerequisite check on S14)
    await missionControlPage.gotoScenario('nats', 'nats-scenario15');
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

  // Generate a test per objective in order
  for (const objective of SCENARIO_15_OBJECTIVES) {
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
