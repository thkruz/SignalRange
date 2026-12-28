import { expect, test } from '@playwright/test';
import { MissionControlPage } from '../pages/mission-control.page';
import { captureCheckpoint, checkpointName } from '../utils/checkpoints';
import { waitUntilHpaReady } from '../utils/hpa-warmup';
import { pressControl, readUnit, sitDown, standUp } from '../utils/room-helpers';
import { answerQuizByText, closeOpsLog, dismissDialogIfPresent, waitForQuizToAppear, waitForSimulationReady } from '../utils/simulation-helpers';
import { advanceUntil, playSkip, simAdvance } from '../utils/test-clock';

/**
 * Scenario 12 - "Planned Maintenance: Return to Service".
 *
 * Closes the S11-S12 mini-arc. VT-01 has finished a waveguide gasket
 * inspection window: antenna stowed, RF chain cold (LNB/BUC/HPA powered
 * off). ME-02 (Catherine) is holding TM-1 traffic. The operator brings
 * Vermont back online in a clean restoration sequence, catches a small
 * leftover from the maintenance crew (BUC gain bumped to 50 dB during
 * bench testing), and then pulls TM-1 traffic back from Maine.
 *
 * Objective types reused from earlier scenarios:
 * - 'quiz': Status-check quiz (Character.SYSTEM)
 * - 'select-station': Asset tree station selection
 * - 'click-tab': Tab navigation
 * - 'auto': Auto-satisfied (signal-detected, receiver-lock)
 * - 'set-tracking-mode': Antenna tracking mode + satellite selection
 * - 'configure-speca': Spectrum analyzer center frequency tuning
 * - 'configure-lnb': Power on LNB + LO + gain
 * - 'configure-buc-gain': BUC gain adjustment (S7 pattern)
 * - 'toggle-switch': Equipment power / enable switches
 * - 'select-satellite': Satellite selection in asset tree (S3 pattern)
 * - 'execute-handover': Handover target select + execute (S3 pattern, ME-02 → VT-01)
 * - 'ops-log': Type an entry into the Operations Log
 */
type ObjectiveType =
  | 'quiz'
  | 'select-station'
  | 'click-tab'
  | 'auto'
  | 'set-tracking-mode'
  | 'configure-speca'
  | 'configure-lnb'
  | 'configure-buc-gain'
  | 'toggle-switch'
  | 'take-control-and-toggle'
  | 'select-satellite'
  | 'execute-handover'
  | 'ops-log';

interface Scenario12Objective {
  id: string;
  title: string;
  type: ObjectiveType;
  correctAnswer?: string;
  /** Read the sim state the keyed answer depends on off the DOM before answering */
  assertBeforeAnswer?: (page: import('@playwright/test').Page) => Promise<void>;
  tabId?: string;
  stationId?: string;
  trackingMode?: string;
  satelliteNoradId?: string;
  waitForAntennaPosition?: boolean;
  specaConfig?: {
    centerFrequency: number; // MHz
    span?: number; // MHz
  };
  lnbConfig?: {
    loFrequency: number; // MHz
    gain: number; // dB
  };
  bucGain?: number; // dB
  switchId?: string;
  switchState?: boolean;
  satelliteAssetId?: string;
  handoverTargetStation?: string;
  /** Extra wait after the action (maintain durations, observation dwells) */
  waitAfterMs?: number;
  logText?: string;
}

const SCENARIO_12_OBJECTIVES: Scenario12Objective[] = [
  // ============================================================
  // MISSION PREPARATION
  // ============================================================
  {
    id: 'review-mission-brief',
    title: 'Review Restoration Brief',
    type: 'quiz',
    correctAnswer: 'Confirmed. Beginning restoration.',
  },

  // ============================================================
  // PHASE 1: PRE-RESTORATION STATE VERIFICATION
  // ============================================================
  {
    id: 'select-vermont-station',
    title: 'Open VT-01',
    type: 'select-station',
    stationId: 'VT-01',
  },
  {
    id: 'pre-restoration-dashboard-tab',
    title: 'Open Dashboard',
    type: 'click-tab',
    tabId: 'dashboard',
  },
  {
    id: 'pre-restoration-dashboard',
    title: 'Confirm Safed State',
    type: 'quiz',
    correctAnswer: 'Antenna stowed, LNB/BUC/HPA powered off, GPSDO still running',
  },

  // ============================================================
  // PHASE 2: ANTENNA RESTORATION
  // ============================================================
  {
    id: 'repoint-antenna-tm1-tab',
    title: 'Open ACU Control',
    type: 'click-tab',
    tabId: 'acu-control',
  },
  {
    id: 'repoint-antenna-tm1',
    title: 'Repoint VT-01 to TIDEMARK-1',
    type: 'set-tracking-mode',
    trackingMode: 'program-track',
    satelliteNoradId: '61525',
    waitForAntennaPosition: true,
  },

  // ============================================================
  // PHASE 3: RX CHAIN RESTORATION
  // ============================================================
  {
    id: 'power-up-lnb-tab',
    title: 'Open RX Analysis',
    type: 'click-tab',
    tabId: 'rx-analysis',
  },
  {
    id: 'power-up-lnb',
    title: 'Power Up LNB',
    type: 'configure-lnb',
    lnbConfig: {
      loFrequency: 5250,
      gain: 65,
    },
    // ME-02-class warm-up: lnb-thermally-stable passes 90 s after power-on
    // (panel shows "Thermal: Warming m:ss"), then holds for 30 s (maintainDuration)
    waitAfterMs: 130000,
  },
  {
    id: 'acquire-tm1-beacon',
    title: 'Acquire TIDEMARK-1 Beacon',
    type: 'configure-speca',
    specaConfig: {
      centerFrequency: 1074.5,
    },
  },
  {
    id: 'verify-rx-modem-lock',
    title: 'Verify RX Modem Lock',
    // observationDwellSeconds: 5 on the lock and C/N reads, then the C/N read quiz
    type: 'quiz',
    correctAnswer: '12 to 14 dB - locked with good margin',
  },

  // ============================================================
  // PHASE 4: POST-MAINTENANCE LEFTOVER SWEEP
  // ============================================================
  {
    id: 'tx-chain-inspection-tab',
    title: 'Open TX Chain',
    type: 'click-tab',
    tabId: 'tx-chain',
  },
  // ============================================================
  // PHASE 5: TX CHAIN RESTORATION
  // ============================================================
  {
    // BUC powers up muted; gain correction follows (the buc-gain-set
    // condition only evaluates on a powered BUC).
    id: 'power-up-buc',
    title: 'Power Up BUC (Muted)',
    type: 'toggle-switch',
    switchId: 'buc-power',
    switchState: true,
  },
  {
    // Inspection comes after BUC power-up: the BUC card shows '--' for gain
    // and LO while it is off
    id: 'tx-chain-inspection',
    title: 'TX Chain Leftover Inspection',
    type: 'quiz',
    correctAnswer: 'BUC gain is at 50 dB, left over from maintenance; operating value is 23 dB',
    // The brief no longer names the leftover (nats-r3-s12-F2): read it off the panel
    assertBeforeAnswer: async (page) => {
      await expect(page.locator('#buc-gain:visible').first()).toHaveValue(/^50(\.0+)?$/u, { timeout: 10000 });
    },
  },
  {
    id: 'correct-buc-gain',
    title: 'Restore BUC Operating Gain',
    type: 'configure-buc-gain',
    bucGain: 23,
  },
  {
    id: 'power-up-hpa',
    title: 'Power Up HPA',
    type: 'take-control-and-toggle',
    switchId: 'hpa-power',
    switchState: true,
  },
  {
    id: 'start-modem-transmitting',
    title: 'Enable TX Modem',
    type: 'toggle-switch',
    switchId: 'tx-transmit-switch',
    switchState: true,
  },
  {
    // TX stays staged cold (BUC muted, HPA disabled): ME-02 still carries
    // TM-1; radiating now would trip the dual-transmission failure. The
    // handover return swaps RF authority automatically.
    id: 'verify-tx-staged',
    title: 'Confirm TX Staged Cold',
    type: 'quiz',
    correctAnswer: 'Two uplinks on one transponder is dual illumination, so the handover keeps only one on the air',
  },

  // ============================================================
  // PHASE 6: HANDOVER RETURN FROM ME-02
  // ============================================================
  {
    id: 'select-maine-station',
    title: 'Switch to ME-02',
    type: 'select-station',
    stationId: 'ME-02',
  },
  {
    id: 'pre-handover-criteria',
    title: 'Confirm Handover-Ready State',
    type: 'quiz',
    correctAnswer: 'Beacon lock + RX modem lock with C/N margin + TX chain staged cold (modem on, BUC muted, HPA disabled)',
  },
  {
    id: 'execute-handover-return-select-sat',
    title: 'Select TIDEMARK-1',
    type: 'select-satellite',
    satelliteAssetId: 'sat-61525',
  },
  {
    id: 'execute-handover-return',
    title: 'Pull Traffic Back to VT-01',
    type: 'execute-handover',
    handoverTargetStation: 'VT-01',
  },
  {
    id: 'verify-handover-success-select-vt',
    title: 'Return to VT-01',
    type: 'select-station',
    stationId: 'VT-01',
  },
  {
    id: 'verify-handover-success',
    title: 'Confirm Return Complete',
    type: 'quiz',
    correctAnswer: 'VT-01 owns TM-1 traffic, ME-02 TX stood down, no packet loss reported, no new alarms',
  },

  // ============================================================
  // PHASE 7: CUSTOMER NOTIFICATION & SHIFT CLOSE
  // ============================================================
  {
    id: 'notify-customer',
    title: 'Notify SeaLink',
    type: 'quiz',
    correctAnswer: 'VT-01 restored, TM-1 traffic returned to primary station, no service interruption observed.',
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
    correctAnswer: 'No warning or critical alarms; TM-1 traffic on primary',
  },
  {
    id: 'log-maintenance-complete-typed',
    title: 'Type the Close-Out into the Ops Log',
    type: 'ops-log',
    logText: 'VT-01 back in service after gasket replacement. BUC gain leftover (50 dB) corrected to 23 dB. TM-1 returned from ME-02.',
  },
  {
    id: 'log-maintenance-complete',
    title: 'Log Maintenance Cycle Complete',
    type: 'quiz',
    correctAnswer: 'VT-01 back in service after gasket replacement. TM-1 returned from ME-02. BUC gain leftover (50 dB) corrected before energizing. No customer impact.',
  },
];

// ============================================================
// Helper Functions
// ============================================================

/**
 * Set the antenna tracking mode by clicking the appropriate button.
 * ACU control tab must be active before calling this.
 */
async function setTrackingMode(page: import('@playwright/test').Page, trackingMode: string): Promise<void> {
  const modeButton = page.locator(`.btn-tracking[data-mode="${trackingMode}"]`);
  await expect(modeButton).toBeVisible({ timeout: 5000 });
  await modeButton.click();
  await simAdvance(page, 300);

  if (trackingMode === 'maintenance' || trackingMode === 'stow') {
    // Phase 29 D4 (nats-r3-s11-F2): MAINT/STOW only stage; the ACU card shows
    // the pending badge and the mode (and the objective) commit at APPLY
    // Scoped to the active station's ACU tab (the visible one), not the first in the DOM
    const acuTab = page.locator('.acu-control-tab:visible');
    const stagedBadge = acuTab.locator('[id$="staged-mode-badge"]');
    await expect(stagedBadge).toHaveText(`${trackingMode === 'stow' ? 'STOW' : 'MAINTENANCE'} pending APPLY`, { timeout: 3000 });
    const applyBtn = acuTab.locator('button[id$="apply-changes-btn"]');
    await expect(applyBtn).toBeEnabled({ timeout: 3000 });
    await applyBtn.click();
    await simAdvance(page, 200);
    await expect(stagedBadge).toBeHidden({ timeout: 3000 });
  }
}

/**
 * Select a target satellite from the ACU dropdown and click Move to Target.
 * Used after setTrackingMode('program-track').
 */
async function selectSatelliteAndMove(page: import('@playwright/test').Page, satelliteNoradId: string): Promise<void> {
  const satelliteSelect = page.locator('select[id$="satellite-select"]');
  await expect(satelliteSelect).toBeVisible({ timeout: 5000 });
  await satelliteSelect.selectOption({ value: satelliteNoradId });
  await simAdvance(page, 200);

  const moveBtn = page.locator('button[id$="move-to-target-btn"]');
  await expect(moveBtn).toBeEnabled({ timeout: 5000 });
  await moveBtn.click();
  await simAdvance(page, 1500);
  const wait = page.locator('button[id$="antenna-target-wait"]');
  await expect(wait).toBeVisible();
  await wait.click();
  await playSkip(page);
  await simAdvance(page, 1500);
  await expect(wait).toBeHidden();
}

/**
 * Wait for antenna movement to complete by polling the simulation state
 * directly. DOM-based polling proved unreliable (display locator misses exit
 * the wait early while the dish is still slewing from stow, which desyncs the
 * whole objective chain).
 */
async function waitForAntennaMovement(page: import('@playwright/test').Page, timeout = 240000): Promise<void> {
  await advanceUntil(
    page,
    () =>
      page.evaluate(() => {
        const sim = (
          window as unknown as {
            signalRange?: { simulationManager?: { groundStations?: Array<{ antennas?: Array<{ state?: { slewing?: boolean; isLocked?: boolean } }> }> } };
          }
        ).signalRange?.simulationManager;
        const antennaState = sim?.groundStations?.[0]?.antennas?.[0]?.state;
        return antennaState ? antennaState.slewing === false && antennaState.isLocked === true : false;
      }),
    { maxMs: timeout, stepMs: 1000, message: 'antenna slew complete and locked' }
  );
  // Give the objectives manager a beat to register the lock
  await simAdvance(page, 1500);
}

/**
 * Configure spectrum analyzer center frequency. Span is optional.
 */
async function configureSpectrumAnalyzer(page: import('@playwright/test').Page, config: { centerFrequency: number; span?: number }): Promise<void> {
  const centerFreqInput = page.locator('#sa-center-freq');
  await expect(centerFreqInput).toBeVisible({ timeout: 5000 });
  await centerFreqInput.fill(config.centerFrequency.toString());
  await centerFreqInput.press('Tab');
  await simAdvance(page, 100);

  if (config.span !== undefined) {
    const spanInput = page.locator('#sa-span');
    await expect(spanInput).toBeVisible();
    await spanInput.fill(config.span.toString());
    await spanInput.press('Tab');
    await simAdvance(page, 100);
  }

  await simAdvance(page, 300);
}

/**
 * Power on the LNB and apply operating LO + gain values.
 * Waits for thermal stabilization after Apply.
 */
async function configureLnb(page: import('@playwright/test').Page, config: { loFrequency: number; gain: number }): Promise<void> {
  const powerSwitch = page.locator('#lnb-power');
  await expect(powerSwitch).toBeVisible({ timeout: 5000 });
  // The static template renders the power switch `checked`; the adapter syncs
  // the real (powered-off) state on a ~1 s throttle. Wait for the first sync
  // before reading, or the click gets skipped and the LNB never powers on.
  await simAdvance(page, 1500);
  if (!(await powerSwitch.isChecked())) {
    await powerSwitch.click();
  }
  await expect(powerSwitch).toBeChecked();
  await simAdvance(page, 500);

  const loInput = page.locator('#lnb-lo-frequency');
  await expect(loInput).toBeVisible();
  await loInput.fill(config.loFrequency.toString());
  await loInput.press('Tab');
  await simAdvance(page, 100);

  const gainInput = page.locator('#lnb-gain');
  await expect(gainInput).toBeVisible();
  await gainInput.fill(config.gain.toString());
  await gainInput.press('Tab');
  await simAdvance(page, 100);

  const applyBtn = page.locator('#lnb-apply-btn');
  await expect(applyBtn).toBeVisible();
  await applyBtn.click();

  const wait = page.locator('#lnb-warmup-wait');
  await expect(wait).toBeVisible();
  await wait.click();
  await playSkip(page);
  await simAdvance(page, 1500);
  await expect(wait).toBeHidden();
  await expect(page.locator('#lnb-thermal-status')).toContainText('Stable');
}

/**
 * Set the BUC gain via the TX Chain panel and click Apply.
 * TX Chain tab must be active.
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
  await simAdvance(page, 300);
}

/**
 * Toggle a switch to the desired state.
 */
async function toggleSwitch(page: import('@playwright/test').Page, switchId: string, desiredState: boolean): Promise<void> {
  const switchEl = page.locator(`#${switchId}`);
  await expect(switchEl).toBeVisible({ timeout: 5000 });
  // Let the adapter's throttled DOM sync settle before reading - the static
  // template can render a stale checked state right after the tab mounts.
  await simAdvance(page, 1200);
  const isChecked = await switchEl.isChecked();
  if (isChecked !== desiredState) {
    await switchEl.click();
    if (desiredState) {
      await expect(switchEl).toBeChecked();
    } else {
      await expect(switchEl).not.toBeChecked();
    }
  }
  await simAdvance(page, 300);
}

/**
 * Select a satellite by clicking its asset-tree item.
 */
async function selectSatellite(page: import('@playwright/test').Page, satelliteAssetId: string): Promise<void> {
  const satTreeItem = page.locator(`[data-asset-id="${satelliteAssetId}"]`);
  await expect(satTreeItem).toBeVisible({ timeout: 10000 });
  await satTreeItem.click();
  await simAdvance(page, 1000);
  await expect(satTreeItem).toHaveClass(/active/, { timeout: 5000 });
}

/**
 * Execute the satellite-dashboard traffic handover to the target station.
 */
async function executeTrafficHandover(page: import('@playwright/test').Page, targetStation: string): Promise<void> {
  const handoverSelect = page.locator('#sat-handover-target');
  await expect(handoverSelect).toBeVisible({ timeout: 5000 });
  await handoverSelect.selectOption({ value: targetStation });
  await simAdvance(page, 300);

  const executeBtn = page.locator('#sat-execute-handover');
  await expect(executeBtn).toBeVisible({ timeout: 5000 });
  await expect(executeBtn).toBeEnabled({ timeout: 10000 });
  await executeBtn.click();

  await simAdvance(page, 2000);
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
async function executeObjective(page: import('@playwright/test').Page, missionControlPage: MissionControlPage, objective: Scenario12Objective): Promise<void> {
  switch (objective.type) {
    case 'quiz':
      await waitForQuizToAppear(page);
      if (objective.assertBeforeAnswer) {
        await objective.assertBeforeAnswer(page);
      }
      await answerQuizByText(page, objective.correctAnswer!);
      // Everything else was prepared during the warm-up; the handover needs the amplifier ready
      if (objective.id === 'verify-tx-staged') {
        await dismissDialogIfPresent(page);
        await missionControlPage.selectTab('tx-chain');
        await waitUntilHpaReady(page, 'Standby, ready');
      }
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
      if (objective.trackingMode === 'program-track' && objective.satelliteNoradId) {
        await selectSatelliteAndMove(page, objective.satelliteNoradId);
      }
      if (objective.waitForAntennaPosition) {
        await waitForAntennaMovement(page);
      }
      break;

    case 'configure-speca':
      await configureSpectrumAnalyzer(page, objective.specaConfig!);
      break;

    case 'configure-lnb':
      await configureLnb(page, objective.lnbConfig!);
      break;

    case 'configure-buc-gain':
      await configureBucGain(page, objective.bucGain!);
      break;

    case 'take-control-and-toggle': {
      // station-acts-s12.spec.ts starts from the game saved here
      if (process.env.SR_CAPTURE) await captureCheckpoint(page, checkpointName('nats-scenario12', objective.id));
      // Refused at the console: the amplifier was left in Local
      const power = page.locator(`#${objective.switchId}`);
      await power.click();
      await expect(page.getByText('Refused: HPA is in Local. Amplifier control is on the redundancy controller in Rack 1').filter({ visible: true }).first()).toBeVisible();
      await expect(power).not.toBeChecked();
      await standUp(page);
      await readUnit(page, 'Redundancy controller');
      await pressControl(page, 'Remote');
      await sitDown(page);
      await toggleSwitch(page, objective.switchId!, objective.switchState!);
      break;
    }

    case 'toggle-switch':
      await toggleSwitch(page, objective.switchId!, objective.switchState!);
      break;

    case 'select-satellite':
      await selectSatellite(page, objective.satelliteAssetId!);
      break;

    case 'execute-handover':
      await executeTrafficHandover(page, objective.handoverTargetStation!);
      break;

    case 'auto':
      // Signal/lock acquisition takes a few seconds in sim time.
      await simAdvance(page, 3000);
      break;

    case 'ops-log':
      await typeOpsLogEntry(page, objective.logText!);
      break;
  }

  if (objective.waitAfterMs) {
    await simAdvance(page, objective.waitAfterMs);
  }

  await dismissDialogIfPresent(page);
}

// ============================================================
// Test Suite
// ============================================================

test.describe('Scenario 12 Full Completion', () => {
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

    // Navigate directly (bypasses prerequisite check on S11)
    await missionControlPage.gotoScenario('nats', 'nats-scenario12');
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
  for (const objective of SCENARIO_12_OBJECTIVES) {
    test(`[${objective.id}] ${objective.title}`, async () => {
      // Antenna repoint needs a longer timeout: the slew from stow (el 90)
      // to TIDEMARK-1 (az 153.1, el 35.1) takes minutes of simulation time.
      if (objective.type === 'set-tracking-mode' && objective.waitForAntennaPosition) {
        test.setTimeout(300000);
      }
      // Handover transfer + service-continuity evaluation can be slow
      if (objective.type === 'execute-handover') {
        test.setTimeout(90000);
      }
      // Long settle waits (LNB warm-up) outlast the default 60 s
      if (objective.waitAfterMs && objective.waitAfterMs > 45000) {
        test.setTimeout(objective.waitAfterMs + 60000);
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
