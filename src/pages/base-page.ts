import { CommandingManager } from '@app/commanding/commanding-manager';
import { BaseElement } from '@app/components/base-element';
import { ContactScheduleManager } from '@app/contact-schedule/contact-schedule-manager';
import { ElectronicAttackManager } from '@app/electronic-attack/electronic-attack-manager';
import { CryptoModule } from '@app/equipment/crypto/crypto-module-core';
import { GeolocationConsoleCore } from '@app/equipment/geolocation-console/geolocation-console-core';
import { EventBus } from '@app/events/event-bus';
import { DualTransmissionViolationData, Events, HpaNoiseAmplificationData, ObjectiveFailedData, ProtectedFreqViolationData, ScenarioTimeExpiredData } from '@app/events/events';
import { FaultInjector } from '@app/faults/fault-injector';
import { HardwareFaultManager } from '@app/faults/hardware-fault-manager';
import { GnssThreatManager } from '@app/gnss-threat/gnss-threat-manager';
import { HamStationService } from '@app/ham/ham-station-service';
import { InterferenceManager } from '@app/interference/interference-manager';
import { LinkBudgetManager } from '@app/link-budget/link-budget-manager';
import { Logger } from '@app/logging/logger';
import { DecisionModal } from '@app/modal/decision-modal';
import { DialogHistoryManager } from '@app/modal/dialog-history-manager';
import { DialogManager } from '@app/modal/dialog-manager';
import { HintModal } from '@app/modal/hint-modal';
import { LevelCompleteModal } from '@app/modal/level-complete-modal';
import { ObjectiveFailedModal } from '@app/modal/objective-failed-modal';
import { QuizModal } from '@app/modal/quiz-modal';
import { TimePenaltyToast } from '@app/modal/time-penalty-toast';
import { ObjectivesManager } from '@app/objectives/objectives-manager';
import { EventAutoLogger } from '@app/ops-log/event-auto-logger';
import { OpsLogManager } from '@app/ops-log/ops-log-manager';
import { PayloadCheckoutManager } from '@app/payload-checkout/payload-checkout-manager';
import { PhysicalPlantService } from '@app/physical/physical-plant-service';
import { NavigationOptions, Router } from '@app/router';
import { ScenarioManager } from '@app/scenario-manager';
import { collectManagerStates, restoreLedgerAndDocument, restoreManagerStates } from '@app/scenarios/checkpoint-manager-states';
import { ScenarioDialogManager } from '@app/scenarios/scenario-dialog-manager';
import { WorkingDocumentManager } from '@app/scenarios/working-document-manager';
import { ScenarioCompletionHandler } from '@app/scoring/scenario-completion-handler';
import { ScoreCalculator } from '@app/scoring/score-calculator';
import { SecurityConsoleCore } from '@app/security-console/security-console-core';
import { AlarmService } from '@app/services/alarm-service';
import { SimulationManager } from '@app/simulation/simulation-manager';
import { SpaceEventManager } from '@app/space-events/space-event-manager';
import { setManagerStateCollector } from '@app/sync/manager-state-types';
import { AppState } from '@app/sync/storage';
import { TelemetryManager } from '@app/telemetry/telemetry-manager';
import { TrafficControlManager } from '@app/traffic/traffic-control-manager';
import { TransecManager } from '@app/transec/transec-manager';
import { ProgressSaveManager } from '@app/user-account/progress-save-manager';
import { ScenarioProgressEntry } from '@app/user-account/types';
import { getUserDataService } from '@app/user-account/user-data-service';
import { WeatherManager } from '@app/weather/weather-manager';

export abstract class BasePage extends BaseElement {
  abstract id: string;
  protected progressSaveManager_: ProgressSaveManager | null = null;
  protected navigationOptions_: NavigationOptions = {};

  show(): void {
    if (!this.dom_) {
      return;
    }
    this.dom_.style.display = 'flex';
  }

  hide(): void {
    if (!this.dom_) {
      return;
    }
    this.dom_.style.display = 'none';
  }

  /**
   * Initialize the progress save manager and completion handler.
   * Call this in subclass init_() methods.
   */
  protected initProgressSaveManager_(): void {
    this.progressSaveManager_ = new ProgressSaveManager();
    this.progressSaveManager_.initialize();

    // Initialize scenario completion handler for scoring popup
    ScenarioCompletionHandler.getInstance().initialize();

    // Initialize time penalty toast to show notifications when penalties are applied
    TimePenaltyToast.getInstance();
  }

  /**
   * Initialize objectives, dialogs, and emit DOM_READY event.
   * Call this in subclass initializeAsync_() methods after page-specific initialization.
   * Note: Caller should ensure SimulationManager is already initialized before calling this.
   */
  protected async initializeObjectivesAndDialogs_(): Promise<void> {
    const scenario = ScenarioManager.getInstance();

    // Check if scenario is already complete (skip if continuing from checkpoint or replaying)
    if (!this.navigationOptions_.continueFromCheckpoint && !this.navigationOptions_.forceReplay && !this.navigationOptions_.experiment) {
      const savedProgress = await this.checkScenarioAlreadyComplete_();
      if (savedProgress) {
        this.showAlreadyCompleteModal_(savedProgress);
        EventBus.getInstance().emit(Events.DOM_READY);
        return; // Skip normal initialization - no timers started
      }
    }

    if (!(await this.prepareMissionOpening_())) return;

    // Initialize ops log manager (always, for all scenarios)
    OpsLogManager.initialize(scenario.settings.scenarioStartWallTime, scenario.settings.scenarioStartDate, scenario.settings.previousShiftLogs);

    // Initialize event auto-logger (logs equipment events at every difficulty)
    EventAutoLogger.getInstance().initialize();

    // Start the C6 physical plant (Phase 38.1): only when the scenario declares one.
    // Outside the objectives block: the sandbox has no objectives but needs its plant.
    if (scenario.settings.physicalPlant) {
      PhysicalPlantService.getInstance();
    }
    // Campaign 3 ham station: opt-in through settings.hamStation, also outside the objectives block
    if (scenario.settings.hamStation) {
      HamStationService.start();
    }

    // Initialize objectives manager if scenario has objectives
    if (scenario.data?.objectives && scenario.data.objectives.length > 0) {
      // Pass scenario time limit if defined
      ObjectivesManager.initialize(scenario.data.objectives, scenario.data.timeLimitSeconds);
      SimulationManager.getInstance().objectivesManager = ObjectivesManager.getInstance();

      // Subscribe to failure events
      this.subscribeToFailureEvents_();

      // Initialize scenario dialog manager for objective completion dialogs
      ScenarioDialogManager.getInstance().initialize();

      // Initialize the Working Document panel (no-op unless the scenario
      // declares settings.workingDocument)
      WorkingDocumentManager.getInstance().initialize();

      this.startScenarioEngines_(scenario);

      // Let SyncManager snapshot the managers into checkpoints (collector hook: no import cycle)
      setManagerStateCollector(collectManagerStates);

      // Initialize quiz modal for status-check objective conditions
      QuizModal.getInstance();
      // and the decision modal for decision conditions
      DecisionModal.getInstance();

      // If we're continuing from a checkpoint, restore objective states
      if (this.navigationOptions_.continueFromCheckpoint) {
        await this.restoreObjectiveStatesFromCheckpoint_();
      }

      // The spacecraft session starts here: it needs the restored clock and state
      if (PayloadCheckoutManager.isInitialized()) {
        const checkout = PayloadCheckoutManager.getInstance();
        await checkout.open();
        // The player left while it loaded, and may have opened the mission again
        if (checkout.isDestroyed) return;
      }

      // Check if all objectives are already complete (e.g., from restored checkpoint)
      // This handles the case where user refreshes after completing but before clicking Continue
      // Skip this check if replaying - we want a fresh start
      if (!this.navigationOptions_.forceReplay) {
        const objectivesManager = ObjectivesManager.getInstance();
        if (objectivesManager.areAllObjectivesCompleted()) {
          Logger.info('All objectives already complete on load, triggering completion flow');
          // Stop all timers since scenario is complete
          objectivesManager.stopAllTimers();
          EventBus.getInstance().emit(Events.OBJECTIVES_ALL_COMPLETED, {
            completedObjectives: [...objectivesManager.getObjectiveStates()],
            totalTime: objectivesManager.getElapsedTime(),
          });
        }
      }
    } else {
      // No objectives (the sandbox): scheduled events, faults and the opt-in
      // mechanics still run, they never depended on an objective
      this.startScenarioEngines_(scenario);
      if (OpsLogManager.isInitialized()) {
        // Resume simulated time immediately
        // (OpsLogManager starts paused by default, waiting for scenario to unlock)
        OpsLogManager.getInstance().resume();
      }
    }

    EventBus.getInstance().emit(Events.DOM_READY);

    // Show intro dialog if available and not continuing from checkpoint
    const introClip = scenario.data?.dialogClips?.intro;
    if (introClip && !this.navigationOptions_.continueFromCheckpoint) {
      DialogManager.getInstance().show(introClip.text, introClip.character, introClip.audioUrl, 'Introduction', introClip.emotion);
    }

    // Initially active objectives never emit OBJECTIVE_ACTIVATED: play their on-start clips after the intro
    if (!this.navigationOptions_.continueFromCheckpoint && scenario.data?.objectives?.length) {
      const activeIds = ObjectivesManager.getInstance()
        .getObjectiveStates()
        .filter((state) => state.isActive && !state.isCompleted)
        .map((state) => state.objective.id);
      ScenarioDialogManager.getInstance().playInitialClips(activeIds);
    }
  }

  /**
   * Start the scheduled-event and opt-in mechanic managers a scenario declares.
   * Runs with or without objectives: a sandbox has none but still authors timed
   * faults, weather and interference.
   */
  private startScenarioEngines_(scenario: ScenarioManager): void {
    // Warm up the weather manager so scheduled events (rain, sun transit)
    // tick from scenario start rather than first ACU-tab render
    if ((scenario.settings.weatherEvents?.length ?? 0) > 0) {
      WeatherManager.getInstance();
      // AlarmService subscribed first (MissionControlPage builds it before
      // the checkpoint await): move its poll behind WeatherManager so it
      // reads this tick's ice and rain, not the last tick's (Phase 33 D7)
      AlarmService.subscribeAfterExistingListeners();
    }

    // Start scheduled interference events (uplink jammers etc.)
    if ((scenario.settings.interferenceEvents?.length ?? 0) > 0) {
      InterferenceManager.getInstance();
    }

    // Start the geolocation console engine (Campaign 5). Must come after
    // InterferenceManager so it can query active emitter events.
    if (scenario.settings.geolocation) {
      GeolocationConsoleCore.getInstance();
    }

    // Start the electronic-attack engine (Campaign 4): a player-driven jam
    // injector + J/S assessment + own-force deconfliction interlock.
    if (scenario.settings.electronicAttack) {
      ElectronicAttackManager.getInstance();
    }

    // Start scheduled transmit-string hardware faults (Campaign 4 redundancy)
    if ((scenario.settings.hardwareFaultEvents?.length ?? 0) > 0) {
      HardwareFaultManager.getInstance();
    }

    // Start the nats-eu (Campaign 2) opt-in mechanics. Each is gated by its
    // own settings block, so no other campaign instantiates them.
    if (scenario.settings.linkBudget) {
      LinkBudgetManager.getInstance();
    }
    if (scenario.settings.commanding) {
      CommandingManager.getInstance();
    }
    if (scenario.settings.contactSchedule) {
      ContactScheduleManager.getInstance();
    }
    if ((scenario.settings.spaceEvents?.length ?? 0) > 0) {
      SpaceEventManager.getInstance();
    }
    if (scenario.settings.security) {
      SecurityConsoleCore.getInstance();
    }
    if (scenario.settings.transec) {
      TransecManager.getInstance();
    }
    if (scenario.settings.gnssThreat) {
      GnssThreatManager.getInstance();
    }
    if (scenario.settings.telemetry) {
      TelemetryManager.getInstance();
    }
    if (scenario.settings.payloadCheckout) {
      PayloadCheckoutManager.getInstance();
    }
  }

  /** A page may hold a fresh mission before objectives and briefing begin. */
  protected async prepareMissionOpening_(): Promise<boolean> {
    return true;
  }

  /**
   * Subscribe to objective/scenario failure events to show the failure modal
   */
  protected subscribeToFailureEvents_(): void {
    const eventBus = EventBus.getInstance();

    eventBus.on(Events.OBJECTIVE_FAILED, (data: ObjectiveFailedData) => {
      ObjectiveFailedModal.getInstance().showFailure({
        title: 'Objective Failed',
        message:
          data.reason === 'unrecoverable'
            ? (data.message ?? `${data.objective.title} can no longer be completed.`)
            : data.reason === 'window-closed'
              ? `The command window closed before you finished: ${data.objective.title}. The pass is over and will not come back this shift.`
              : `Time expired for: ${data.objective.title}`,
        objectiveId: data.objectiveId,
        isScenarioTimeout: false,
      });
    });

    eventBus.on(Events.SCENARIO_TIME_EXPIRED, (data: ScenarioTimeExpiredData) => {
      const minutes = Math.floor(data.timeLimit / 60);
      const minuteWord = minutes === 1 ? 'minute' : 'minutes';
      ObjectiveFailedModal.getInstance().showFailure({
        title: 'Mission Failed',
        message: `Scenario time limit of ${minutes} ${minuteWord} has expired.`,
        isScenarioTimeout: true,
      });
    });

    eventBus.on(Events.DUAL_TRANSMISSION_VIOLATION, (data: DualTransmissionViolationData) => {
      ObjectiveFailedModal.getInstance().showFailure({
        title: 'Mission Failed',
        message: `CRITICAL ERROR: Dual transmission detected! Ground stations ${data.groundStation1Id} and ${data.groundStation2Id} are both transmitting to satellite ${data.satelliteNoradId}. This causes satellite interference and mission failure.`,
        isScenarioTimeout: false,
      });
    });

    eventBus.on(Events.HPA_NOISE_AMPLIFICATION, (data: HpaNoiseAmplificationData) => {
      const bucStatus = data.bucMuted ? 'muted' : 'off';
      ObjectiveFailedModal.getInstance().showFailure({
        title: 'Mission Failed',
        message: `CRITICAL ERROR: HPA is amplifying noise! The BUC is ${bucStatus} but HPA is enabled. Always disable HPA before muting or turning off the BUC to prevent equipment damage.`,
        isScenarioTimeout: false,
      });
    });

    eventBus.on(Events.PROTECTED_FREQ_VIOLATION, (data: ProtectedFreqViolationData) => {
      ObjectiveFailedModal.getInstance().showFailure({
        title: 'Mission Failed',
        message: `FRATRICIDE: your jam waveform at ${(data.jamFrequencyHz / 1e6).toFixed(1)} MHz overlaps the protected ${data.protectedBandLabel}. Deconflict the jam frequency against friendly SATCOM before keying the transmitter - own-force interference is a mission-ending error.`,
        isScenarioTimeout: false,
      });
    });
  }

  /**
   * Restore objective states from checkpoint after ObjectivesManager has been initialized
   */
  protected async restoreObjectiveStatesFromCheckpoint_(): Promise<void> {
    if (!this.progressSaveManager_) {
      return;
    }

    try {
      const scenario = ScenarioManager.getInstance();
      const checkpoint = (await this.progressSaveManager_.loadCheckpoint(scenario.data.id)) as {
        state: AppState;
      };

      // Everything below is synchronous: no await between the ops-log clock jump
      // and the manager restores, so no tick sees the new clock with old managers.
      const managerStates = checkpoint?.state?.managerStates;

      // (1) Manager state (older checkpoints have none: unchanged behaviour)
      try {
        restoreManagerStates(managerStates);
      } catch (error) {
        Logger.error('Failed to restore manager states from checkpoint:', error);
      }

      // (2) OpsLogManager state (jumps the scenario clock)
      try {
        if (checkpoint?.state?.opsLogState && OpsLogManager.isInitialized()) {
          OpsLogManager.getInstance().restoreState(checkpoint.state.opsLogState);
          Logger.info('OpsLogManager state restored from checkpoint');
        }
      } catch (error) {
        Logger.error('Failed to restore ops log from checkpoint:', error);
      }

      // (3) Objectives
      try {
        if (checkpoint?.state?.objectiveStates) {
          const objectivesManager = ObjectivesManager.getInstance();
          objectivesManager.restoreState(checkpoint.state.objectiveStates, checkpoint.state.scenarioTimeRemaining);
          Logger.info('Objective states restored from checkpoint');

          // Reconstruct dialog history from completed objectives
          DialogHistoryManager.getInstance().reconstructFromCompletedObjectives(scenario.data.dialogClips, checkpoint.state.objectiveStates, scenario.data.objectives ?? []);
        }
      } catch (error) {
        Logger.error('Failed to restore objective states from checkpoint:', error);
        // Continue without restoring objectives - they'll start fresh
      }

      // (4) Event-time ledger (saved stamps win over the restore's re-stamps) and working document
      try {
        restoreLedgerAndDocument(managerStates);
        if (WeatherManager.hasInstance()) WeatherManager.getInstance().refreshRestoredConditions();
        AlarmService.restoreCheckpointState(managerStates?.alarms);
        AlarmService.subscribeAfterExistingListeners();
      } catch (error) {
        Logger.error('Failed to restore ledger and working document from checkpoint:', error);
      }
    } catch (error) {
      Logger.error('Failed to restore objective states from checkpoint:', error);
      // Continue without restoring objectives - they'll start fresh
    }
  }

  /**
   * Clean up progress save manager and completion handler.
   * Call this in subclass destroy() methods.
   */
  protected disposeProgressSaveManager_(): void {
    if (this.progressSaveManager_) {
      this.progressSaveManager_.dispose();
      this.progressSaveManager_ = null;
    }

    // Clean up scenario completion handler
    ScenarioCompletionHandler.destroy();

    // Singletons that subscribe to the EventBus once, in their constructor.
    // Page teardown replaces the bus (EventBus.destroy), so a survivor keeps
    // a dead subscription and goes deaf in the next scenario of the same tab:
    // the overtime toast never showed after the first scenario, a requested
    // hint never rendered, traffic ownership kept the last scenario's owner
    // and stopped updating, and faults stopped clearing on scenario change.
    // Destroy them here; the next page recreates them on the new bus.
    TimePenaltyToast.dispose();
    HintModal.destroy();
    TrafficControlManager.destroy();
    FaultInjector.resetInstance();
    setManagerStateCollector(null);
    // Key material (and an injected key mismatch) must not carry into the next scenario
    CryptoModule.resetInstance();
  }

  /**
   * Check if the current scenario is already marked as complete.
   * Returns the saved progress entry if complete, null otherwise.
   * Uses direct per-scenario API for efficient lookup.
   */
  private async checkScenarioAlreadyComplete_(): Promise<ScenarioProgressEntry | null> {
    const scenario = ScenarioManager.getInstance();
    const scenarioId = scenario.data?.id;
    if (!scenarioId) {
      return null;
    }

    try {
      // Cap how long the remote progress check can block scenario start. The
      // request retries failed fetches with exponential backoff (~7s total),
      // and this call is awaited before the screen transitions - so a slow or
      // unreachable backend (offline, or a CORS-blocked dev origin) would stall
      // "Start" for several seconds. If the check does not answer quickly,
      // proceed into the scenario; the worst case is replaying an
      // already-complete scenario, which is harmless.
      const COMPLETION_CHECK_TIMEOUT_MS = 1500;
      const progress = await Promise.race([
        // Swallow the eventual rejection so that when the timeout wins the race
        // the still-pending request (which keeps retrying in the background)
        // does not surface as an unhandled promise rejection.
        getUserDataService()
          .getScenarioProgress(scenarioId)
          .catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), COMPLETION_CHECK_TIMEOUT_MS)),
      ]);

      // Return null if no progress or not completed
      if (!progress?.completedAt) {
        return null;
      }

      // Convert to legacy ScenarioProgressEntry format for compatibility
      return {
        completedObjectives: progress.completedObjectives,
        score: progress.score,
        basePoints: progress.basePoints,
        timeBonus: progress.timeBonus,
        quizPenalties: progress.quizPenalties,
        completedAt: progress.completedAt,
        lastPlayed: progress.lastPlayed,
      };
    } catch (error) {
      Logger.error('Failed to check scenario completion status:', error);
      return null;
    }
  }

  /**
   * Show the completion modal for an already-complete scenario.
   */
  private showAlreadyCompleteModal_(savedProgress: ScenarioProgressEntry): void {
    const scenario = ScenarioManager.getInstance();
    const campaignId = this.extractCampaignId_();

    const timeBonus = savedProgress.timeBonus ?? 0;
    LevelCompleteModal.getInstance().showCompletion(
      {
        score: {
          basePoints: savedProgress.basePoints ?? 0,
          timeBonus,
          quizPenalties: savedProgress.quizPenalties ?? 0,
          timePenalties: savedProgress.timePenalties ?? 0,
          hintPenalties: savedProgress.hintPenalties ?? 0,
          decisionPenalties: 0, // folded into quizPenalties in the saved record
          totalScore: savedProgress.score ?? 0,
          objectiveBreakdown: [], // Not saved, show empty for replays
          timeRemainingSeconds: timeBonus * ScoreCalculator.TIME_BONUS_DIVISOR,
        },
        elapsedTimeSeconds: 0,
        campaignId,
        scenarioId: scenario.data?.id ?? '',
      },
      undefined,
      true
    );
  }

  /**
   * Extract campaign ID from current route.
   * Route format: /campaigns/{campaignId}/scenarios/{scenarioId}
   */
  private extractCampaignId_(): string {
    const path = Router.getInstance().getCurrentPath();
    const match = path.match(/^\/campaigns\/([^/]+)/);
    return match?.[1] ?? 'nats';
  }
}
