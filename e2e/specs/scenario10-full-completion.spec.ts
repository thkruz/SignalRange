import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { answerQuizByText, closeOpsLog, dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, playSkip, simAdvance } from '../utils/test-clock';

/**
 * Scenario 10 - "Customer Pass": High-Throughput Window on AURORA-7.
 *
 * SeaLink booked a 30-minute high-priority pass on AURORA-7. Marcus Chen is on
 * the line throughout. The operator switches the antenna from program-track to
 * step-track for the inclined orbit, tightens HPA backoff from 10 dB to 6 dB
 * for the pass window, holds sustained margin, then restores 10 dB backoff at
 * window close.
 *
 * Objective types:
 * - 'quiz': Status-check quiz (Character.SYSTEM)
 * - 'select-station': Asset tree station selection (VT-01)
 * - 'click-tab': Tab navigation
 * - 'auto': Auto-satisfied by simulation state (no user action) - used for
 *   maintain-duration objectives and pre-configured-state checks
 * - 'set-tracking-mode': Antenna tracking mode change (step-track, no satellite reselect)
 * - 'configure-hpa-backoff': HPA backoff field + Apply button
 * - 'ops-log': Type an entry into the Operations Log
 */
type ObjectiveType = 'quiz' | 'select-station' | 'click-tab' | 'auto' | 'set-tracking-mode' | 'configure-hpa-backoff' | 'ops-log' | 'objective-skip';

interface Scenario10Objective {
  id: string;
  title: string;
  type: ObjectiveType;
  correctAnswer?: string;
  tabId?: string;
  stationId?: string;
  trackingMode?: string;
  hpaBackoff?: number;
  logText?: string;
  /** Seconds to wait for an 'auto' objective with maintainDuration */
  autoWaitSeconds?: number;
  /** For 'objective-skip': the station-clock time the skip lands at, 'HH:MM' (Phase 28 D1) */
  skipLandsAt?: string;
  /** For 'objective-skip': the hold's label as the tooltip names it (Phase 29 D15) */
  skipLabel?: string;
}

/** Station clock (HUD #utc-clock) as minutes past midnight */
async function readStationClockMinutes(page: import('@playwright/test').Page): Promise<number> {
  const text = (await page.locator('#utc-clock').textContent()) ?? '';
  const match = /(\d{2}):(\d{2})(?::(\d{2}))?/u.exec(text);

  return match ? Number(match[1]) * 60 + Number(match[2]) + Number(match[3] ?? 0) / 60 : Number.NaN;
}

const SCENARIO_10_OBJECTIVES: Scenario10Objective[] = [
  // ============================================================
  // MISSION PREPARATION
  // ============================================================
  {
    id: 'review-mission-brief',
    title: 'Review Customer Pass Brief',
    type: 'quiz',
    correctAnswer: 'Yes - link is up on program-track. Switching to pass configuration.',
  },

  // ============================================================
  // PHASE 1: PRE-PASS TRACKING SETUP
  // ============================================================
  {
    id: 'select-vermont-station',
    title: 'Open VT-01',
    type: 'select-station',
    stationId: 'VT-01',
  },
  {
    id: 'dashboard-sweep-tab',
    title: 'Open Dashboard',
    type: 'click-tab',
    tabId: 'dashboard',
  },
  {
    id: 'dashboard-sweep',
    title: 'Pre-Pass Alarm Sweep',
    type: 'quiz',
    correctAnswer: 'No warning or critical alarms - link up on AURORA-7',
  },
  {
    id: 'why-step-track',
    title: 'Confirm Tracking Mode for the Pass',
    type: 'quiz',
    correctAnswer: 'Inclined orbit drift will degrade C/N across the pass - step-track holds beacon optimum continuously',
  },
  {
    id: 'enable-step-track-tab',
    title: 'Open ACU Control',
    type: 'click-tab',
    tabId: 'acu-control',
  },
  {
    id: 'enable-step-track',
    title: 'Switch to Step-Track',
    type: 'set-tracking-mode',
    trackingMode: 'step-track',
  },
  {
    id: 'acquire-stable-beacon',
    title: 'Acquire Stable Beacon Lock',
    type: 'auto',
    autoWaitSeconds: 20,
  },

  // ============================================================
  // PHASE 2: CUSTOMER LINK VERIFICATION
  // ============================================================
  {
    id: 'verify-rx-lock-tab',
    title: 'Open RX Analysis',
    type: 'click-tab',
    tabId: 'rx-analysis',
  },
  {
    id: 'verify-rx-lock',
    title: 'Verify Customer Downlink',
    type: 'auto',
    autoWaitSeconds: 5,
  },
  {
    id: 'payload-integrity-check',
    title: 'Payload Data Integrity',
    type: 'quiz',
    correctAnswer: 'Frame sync locked + CRC valid + FEC engaged with no uncorrectables',
  },
  {
    id: 'verify-uplink-active-tab',
    title: 'Open TX Chain',
    type: 'click-tab',
    tabId: 'tx-chain',
  },
  {
    id: 'verify-uplink-active',
    title: 'Verify Uplink Return Path',
    type: 'auto',
    autoWaitSeconds: 5,
  },

  // ============================================================
  // PHASE 3: HPA BACKOFF OPTIMIZATION
  // ============================================================
  {
    id: 'assess-current-backoff',
    title: 'Assess Current HPA Backoff',
    type: 'quiz',
    correctAnswer: 'Safe but conservative - tighter backoff gives the customer more EIRP without breaking the amp',
  },
  {
    id: 'optimize-hpa-backoff',
    title: 'Tighten HPA Backoff for the Pass',
    type: 'configure-hpa-backoff',
    hpaBackoff: 6,
  },
  {
    id: 'verify-no-overdrive',
    title: 'Confirm HPA Stays Linear',
    type: 'auto',
    autoWaitSeconds: 15,
  },
  {
    id: 'imd-tradeoff-check',
    title: 'Acknowledge the IMD Cost',
    type: 'quiz',
    correctAnswer: 'IMD products rise as the amp moves closer to saturation - monitor for overdrive across the window',
  },

  // ============================================================
  // PHASE 4: THE PASS WINDOW (Phase 27 Q4: standby and window are skips)
  // ============================================================
  {
    id: 'stand-by-for-window',
    title: 'Stand By for the 10:00 Window',
    type: 'objective-skip',
    skipLandsAt: '10:00',
    skipLabel: 'the standby',
  },
  {
    id: 'sustain-rx-margin',
    title: 'Window Open: Customer Downlink Margin',
    type: 'auto',
    autoWaitSeconds: 35,
  },
  {
    id: 'sustain-beacon-track',
    title: 'Hold Through the Window',
    type: 'objective-skip',
    skipLandsAt: '10:30',
    skipLabel: 'the SeaLink pass window',
  },

  // ============================================================
  // PHASE 5: PASS CLOSE
  // ============================================================
  {
    id: 'restore-conservative-backoff',
    title: 'Restore Conservative Backoff',
    type: 'configure-hpa-backoff',
    hpaBackoff: 10,
  },
  {
    id: 'final-pass-snapshot',
    title: 'Final Pass Disposition',
    type: 'quiz',
    correctAnswer: 'AURORA-7 pass complete - step-track held throughout, C/N margin sustained, no overdrive events, HPA returned to 10 dB',
  },
  {
    id: 'log-customer-pass-typed',
    title: 'Type the Pass into the Ops Log',
    type: 'ops-log',
    logText: 'SeaLink pass on AURORA-7 complete. Step-track held, HPA backoff 6 dB for the window, restored to 10 dB.',
  },
  {
    id: 'log-customer-pass',
    title: 'Log the Customer Pass',
    type: 'quiz',
    correctAnswer: 'SeaLink pass on AURORA-7 - step-track, HPA 6 dB backoff for the window then restored to 10 dB. Margin held, no link events.',
  },
];

// ============================================================
// Helper Functions
// ============================================================

/**
 * Set the antenna tracking mode by clicking the appropriate button.
 * ACU control tab must be active before calling this. For step-track on
 * AURORA-7 the satellite selection is already correct from the scenario
 * preconfig, so no target reselection is required.
 */
async function setTrackingMode(page: import('@playwright/test').Page, trackingMode: string): Promise<void> {
  // Step-track is an optimization toggle on top of program-track, not a
  // separate mode button (same pattern as the scenario 6 spec).
  if (trackingMode === 'step-track') {
    const stepTrackToggle = page.locator('input[id$="step-track-toggle"]');
    await expect(stepTrackToggle).toBeVisible({ timeout: 5000 });

    if (!(await stepTrackToggle.isChecked())) {
      await stepTrackToggle.click();
    }
    await expect(stepTrackToggle).toBeChecked();
    await simAdvance(page, 300);
    return;
  }

  const modeButton = page.locator(`.btn-tracking[data-mode="${trackingMode}"]`);
  await expect(modeButton).toBeVisible({ timeout: 5000 });
  await modeButton.click();
  await simAdvance(page, 500);

  // Some tracking modes require an explicit Apply click. Only click Apply if
  // the button surfaces as enabled.
  const applyBtn = page.locator('button[id$="apply-changes-btn"]');
  if (await applyBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
    if (await applyBtn.isEnabled({ timeout: 500 }).catch(() => false)) {
      await applyBtn.click();
      await simAdvance(page, 300);
    }
  }
}

/**
 * Configure HPA backoff to achieve target output power.
 * Lower backoff = higher output power.
 */
async function configureHpaBackoff(page: import('@playwright/test').Page, backoff: number): Promise<void> {
  const backoffInput = page.locator('#hpa-backoff');
  await expect(backoffInput).toBeVisible({ timeout: 5000 });
  await backoffInput.fill(backoff.toString());
  await backoffInput.press('Tab');
  await simAdvance(page, 150);

  const applyBtn = page.locator('#hpa-apply-btn');
  await expect(applyBtn).toBeVisible({ timeout: 5000 });
  await applyBtn.click();
  await simAdvance(page, 400);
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

/**
 * Execute an objective based on its type.
 */
async function executeObjective(page: import('@playwright/test').Page, missionControlPage: MissionControlPage, objective: Scenario10Objective): Promise<void> {
  switch (objective.type) {
    case 'quiz':
      await waitForQuizToAppear(page);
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

    case 'set-tracking-mode':
      await setTrackingMode(page, objective.trackingMode!);
      break;

    case 'configure-hpa-backoff':
      await configureHpaBackoff(page, objective.hpaBackoff!);
      break;

    case 'auto':
      await simAdvance(page, (objective.autoWaitSeconds ?? 2) * 1000);
      break;

    case 'objective-skip': {
      // The objective's wait is offered as a command-bar skip once it is ready
      const skip = page.locator('#objective-skip-control');
      await expect(skip).toBeVisible({ timeout: 20000 });
      if (objective.skipLandsAt) {
        // Phase 28 D1 (nats-r3-s10-F1/F2): the skip runs to the end of the
        // hold on the station clock, and the mission countdown holds meanwhile
        await expect(page.locator('#objective-skip-control-label')).toHaveText(`Skip to ${objective.skipLandsAt}`, { timeout: 10000 });
        if (objective.skipLabel) {
          // Phase 29 D15 (nats-r4-s10-F3): the tooltip names the hold once, without restating the time
          const title = await skip.getAttribute('title');
          expect(title?.startsWith(`Skip to ${objective.skipLandsAt}, the end of ${objective.skipLabel}.`)).toBe(true);
        }
        await expect(page.locator('#scenario-timer-hold')).toBeVisible();
      }
      await skip.click();
      await playSkip(page);
      await simAdvance(page, 6000);
      if (objective.skipLandsAt) {
        const [hh, mm] = objective.skipLandsAt.split(':').map(Number);
        const target = hh * 60 + mm;
        const now = await readStationClockMinutes(page);
        expect(now).toBeGreaterThanOrEqual(target);
        // Lands at the end of the hold, not minutes past it
        expect(now).toBeLessThan(target + 1);
      }
      break;
    }

    case 'ops-log':
      await typeOpsLogEntry(page, objective.logText!);
      break;
  }

  await dismissDialogIfPresent(page);
}

// ============================================================
// Test Suite
// ============================================================

test.describe('Scenario 10 Full Completion', () => {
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

    // Navigate directly (bypasses prerequisite check on S9)
    await missionControlPage.gotoScenario('nats', 'nats-scenario10');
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

  for (const objective of SCENARIO_10_OBJECTIVES) {
    test(`[${objective.id}] ${objective.title}`, async () => {
      // Sustained-margin and beacon-track holds need longer timeouts than the default
      if (objective.type === 'auto' && (objective.autoWaitSeconds ?? 0) >= 25) {
        test.setTimeout(120000);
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
