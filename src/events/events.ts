import { GroundStationState } from '@app/assets/ground-station/ground-station-state';
import { AntennaState } from '@app/equipment/antenna';
import type { CryptoKeyExpiredData, CryptoKeyRotatedData, CryptoStateChangedData, CryptoZeroizedData } from '@app/equipment/crypto/crypto-types';
import { RealTimeSpectrumAnalyzerState } from '@app/equipment/real-time-spectrum-analyzer/real-time-spectrum-analyzer';
import { ReceiverModemState } from '@app/equipment/receiver/receiver';
import { AGCState } from '@app/equipment/rf-front-end/agc-module';
import { BUCState } from '@app/equipment/rf-front-end/buc-module';
import { CouplerState } from '@app/equipment/rf-front-end/coupler-module/coupler-module';
import { IfFilterBankState } from '@app/equipment/rf-front-end/filter-module';
import { GPSDOState } from '@app/equipment/rf-front-end/gpsdo-module';
import { HPAState } from '@app/equipment/rf-front-end/hpa-module';
import { LNBState } from '@app/equipment/rf-front-end/lnb-module';
import { NotchFilterState } from '@app/equipment/rf-front-end/notch-filter-module';
import { OMTState } from '@app/equipment/rf-front-end/omt-module/omt-module';
import { RFFrontEndState } from '@app/equipment/rf-front-end/rf-front-end-core';
import { TransmitterModem } from '@app/equipment/transmitter/transmitter';
import type { Character } from '@app/modal/character-enum';
import { ConditionState, ConditionType, Objective, ObjectiveState } from '@app/objectives/objective-types';
import { OpsLogEntry } from '@app/ops-log/ops-log-types';
import { RfSignal } from '@app/types';
import { Milliseconds } from 'ootk';

// Antenna Event specific interfaces
export interface AntennaLoopbackChangedData {
  loopback: boolean;
}

export interface AntennaHpaChangedData {
  hpa: boolean;
}

export interface AntennaTrackChangedData {
  track: boolean;
}

export interface AntennaLockedData {
  locked: boolean;
}

export interface AntennaPowerChangedData {
  operational: boolean;
}

export interface AntennaErrorData {
  message: string;
}

/**
 * A commanded antenna move has arrived (nats-r6-s11-F1): the pedestal stopped
 * slewing, or a program track pulled in and holds lock on its moving bird
 */
export interface AntennaSlewCompleteData {
  /** The antenna's state at arrival (identifies the station) */
  state: AntennaState;
  mode: AntennaState['trackingMode'];
  /** Pedestal position at arrival, degrees */
  azimuth: number;
  elevation: number;
  /** Program-track target, null in any other mode */
  targetSatelliteId: number | null;
  targetSatelliteName: string | null;
}

// TX Event specific interfaces
/** What a TX_CONFIG_CHANGED event reports, for the Ops Log (absent: a state refresh) */
export type TxModemAction = 'config' | 'transmit-on' | 'transmit-off' | 'power-on' | 'boot-complete' | 'power-off' | 'loopback-on' | 'loopback-off' | 'fault-reset';

export interface TxConfigChangedData {
  uuid: string;
  /** modem_number of the modem in `config` */
  modem: number;
  config: TransmitterModem;
  /** The operator or automation action behind the change (Ops Log wording) */
  action?: TxModemAction;
  /**
   * Why an automatic action happened, e.g. 'handover'; the Ops Log line ends
   * "(handover)" like the sibling automatic lines (nats-r4-s11-F3). Absent
   * for an operator action.
   */
  reason?: string;
}

/**
 * An operator action on an equipment core that no state event reports on its
 * own (BUC gain, HPA back-off, LNB / HPA power), for the Ops Log
 * (nats-r4-s07-F1, s12-F2). `module` is the module object, so the logger can
 * tag the line with its station.
 */
export interface EquipmentActionData {
  message: string;
  /** Equipment tag for the log source, e.g. "RF FE" */
  system: string;
  module: unknown;
}

export interface TxActiveModemChangedData {
  uuid: string;
  activeModem: number;
}

export interface TxTransmitChangedData {
  uuid: string;
  modem: number;
  transmitting: boolean;
  rfSignal: RfSignal;
}

export interface TxErrorData {
  message: string;
}

// RX Event specific interfaces
export interface RxConfigChangedData {
  uuid: string;
  modem: number;
  config: ReceiverModemState;
}

export interface RxActiveModemChangedData {
  uuid: string;
  activeModem: number;
}

export interface RxSignalFoundData {
  uuid: string;
  modem: number;
}

export interface RxSignalLostData {
  uuid: string;
  modem: number;
}

// Objectives Event specific interfaces
export interface ObjectiveActivatedData {
  objectiveId: string;
  objective: Objective;
  activatedAt: number;
}

export interface ObjectiveCompletedData {
  objectiveId: string;
  objective: Objective;
  completedAt: number;
}

export interface ObjectiveConditionChangedData {
  objectiveId: string;
  conditionIndex: number;
  isSatisfied: boolean;
  conditionState: ConditionState;
}

export interface ObjectiveConditionEvaluatedData {
  objectiveId: string;
  conditionIndex: number;
  type: ConditionType;
  isSatisfied: boolean;
  /** The value the check compared against its target (frequency, mode, power...). Undefined for boolean-only checks. */
  observed: unknown;
}

export interface ObjectiveObservationPendingData {
  objectiveId: string;
  conditionIndex: number;
  /** The observation tab id the row is read on */
  tab: string;
}

export interface ObjectivesAllCompletedData {
  completedObjectives: ObjectiveState[];
  totalTime: number;
}

export interface ObjectiveFailedData {
  objectiveId: string;
  objective: Objective;
  failedAt: number;
  /** timeout: its countdown ran out; window-closed: it needs the command link and the pass is over; unrecoverable: its `failWhen` check says it can no longer be met */
  reason: 'timeout' | 'window-closed' | 'unrecoverable';
  /** unrecoverable: the objective's own explanation of why it can no longer be met */
  message?: string;
}

// Quiz Event specific interfaces
/** Optional study metadata a quiz can carry (Campaign 3 Technician quizzes) */
export interface QuizExtras {
  quizSource?: { kind: 'official' | 'applied'; questionId?: string; group?: string; poolRevision?: string; localId?: string };
  figureUrl?: string;
  figureAlt?: string;
  /** Per-option feedback shown after that option is chosen wrongly (index = original option index) */
  wrongAnswerFeedback?: string[];
  reviewHint?: string;
}

export interface QuizShowData extends QuizExtras {
  objectiveId: string;
  conditionIndex: number;
  question: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  pointPenalty: number;
  /** Which character asks the question (default: CHARLIE_BROOKS) */
  character?: Character;
  /** If true, options will not be randomized (use for "All of the above" questions) */
  preserveOptionOrder?: boolean;
  /** Answers given and points lost before this showing (absent on a first showing) */
  priorAttempts?: number;
  priorPointsDeducted?: number;
}

export interface QuizAnsweredData {
  objectiveId: string;
  conditionIndex: number;
  isCorrect: boolean;
  selectedIndex: number;
  attempts: number;
  pointsDeducted: number;
}

export interface QuizCompletedData {
  objectiveId: string;
  conditionIndex: number;
  totalAttempts: number;
  totalPointsDeducted: number;
}

export interface QuizDismissedData {
  objectiveId: string;
  conditionIndex: number;
}

export interface QuizPendingData {
  objectiveId: string;
  conditionIndex: number;
}

export interface QuizPassedData {
  objectiveId: string;
  conditionIndex: number;
  attempts: number;
  pointsDeducted: number;
}

// ── Decision events (for decision conditions, phase 18) ──────────────────────

/** One evidence latch the decision depends on, as shown to the player */
export interface DecisionEvidenceStatus {
  id: string;
  label: string;
  ready: boolean;
}

export interface DecisionShowData {
  objectiveId: string;
  conditionIndex: number;
  prompt: string;
  /** Option labels only - rules and consequences never reach the UI */
  options: string[];
  explanation?: string;
  pointPenalty: number;
  character?: Character;
  preserveOptionOrder?: boolean;
  evidence: DecisionEvidenceStatus[];
}

/** Modal -> manager: the player chose an option */
export interface DecisionAnsweredData {
  objectiveId: string;
  conditionIndex: number;
  optionIndex: number;
}

/** Manager -> modal: how the chosen option graded (and whether timers should pause) */
export interface DecisionGradedData {
  objectiveId: string;
  conditionIndex: number;
  optionIndex: number;
  correct: boolean;
  evidenced: boolean;
  missingEvidence: string[];
  feedback?: string;
  attempts: number;
  pointsDeducted: number;
}

/** Modal -> everyone: Continue pressed after a correct answer */
export interface DecisionResolvedData {
  objectiveId: string;
  conditionIndex: number;
  totalAttempts: number;
  totalPointsDeducted: number;
}

export interface DecisionDismissedData {
  objectiveId: string;
  conditionIndex: number;
}

export interface DecisionPendingData {
  objectiveId: string;
  conditionIndex: number;
}

// Hint Event specific interfaces
export interface HintRequestedData {
  objectiveId: string;
  conditionIndex: number;
  hint: string;
  penaltyPoints: number;
}

export interface HintShownData {
  objectiveId: string;
  conditionIndex: number;
  hint: string;
}

export interface ScenarioTimeExpiredData {
  elapsedTime: number;
  timeLimit: number;
}

export interface TimePenaltyAppliedData {
  objectiveId: string;
  objectiveTitle: string;
  pointsDeducted: number;
  message?: string;
  elapsedTime: number;
  threshold: number;
}

// Progress Save Event specific interfaces
export interface ProgressSaveStartData {
  timestamp: number;
}

export interface ProgressSaveSuccessData {
  timestamp: number;
  checkpointId: string;
}

export interface ProgressSaveErrorData {
  timestamp: number;
  error: Error;
}

// Alarm Event specific interfaces
export interface AggregatedAlarm {
  severity: 'error' | 'warning' | 'info' | 'success';
  message: string;
  assetId: string;
  equipmentType: string;
  equipmentIndex: number;
  /**
   * Station-clock ms when AlarmService first saw this alarm (its raise time),
   * kept for the alarm's whole life even as a live number in its text moves
   * (nats-r4-s01-F2)
   */
  raisedAtMs?: number;
}

export interface AlarmStateChangedData {
  /** A restored baseline updates displays without inventing an operator event. */
  restored?: boolean;
  /** Every active alarm, most severe first (nats-r4-s16-F1: not only the top tier) */
  alarms: AggregatedAlarm[];
  highestSeverity: 'error' | 'warning' | 'info' | 'success';
}

// Weather Event specific interfaces
export interface WeatherEventData {
  id: string;
  groundStationId: string;
  type: 'snow' | 'rain' | 'fog' | 'wind' | 'dust' | 'hail' | 'ice' | 'storm' | 'sun-transit';
  severity: 'minor' | 'moderate' | 'severe';
  startTime: number;
  duration: number;
  /** dB off the link margin. Only told: rain and sun-transit losses are computed */
  linkMarginDegradation: number;
  /** sun-transit: how near the middle of the Sun comes to the beam, degrees (default 0, straight through it) */
  closestApproachDeg?: number;
  /** rain/storm: peak rain rate in mm/h (default from severity: 4 / 12 / 30) */
  rainRateMmPerHour?: number;
  /** wind/storm: sustained wind in m/s (default from severity: wind 8 / 14 / 22, storm 10 / 18 / 26); de-points the beam */
  windSpeedMps?: number;
  /**
   * snow/ice/hail: ice the feed heater can melt against this storm, dB per
   * minute (Phase 27 Q5). Default: the heater outmelts any buildup
   * (WeatherManager.MELT_RATE_DB_PER_SECOND, 1 dB/min) and no ice forms while
   * it runs. Set lower for a storm whose wind and wet-snow rate exceed what the
   * heater was sized for: the buildup continues with the heater on, slowed by
   * this rate, toward max - rate x tau.
   */
  heaterMeltDbPerMin?: number;
  /** When set, startTime counts from this objective's activation instead of mission start */
  startAfterObjectiveId?: string;
  /** With startAfterObjectiveId: the event does not start before this many seconds of mission time */
  earliestStartTime?: number;
}

export interface WeatherMissionFailureData {
  groundStationId: string;
  satelliteId: number;
  weatherEventId: string;
  currentCN: number | null;
  requiredCN: number;
}

// Handover Event specific interfaces
export interface HandoverInitiatedData {
  satelliteId: number;
  sourceStationId: string;
  targetStationId: string;
}

export interface HandoverReadyData {
  satelliteId: number;
  sourceStationId: string;
  targetStationId: string;
}

export interface HandoverCompleteData {
  satelliteId: number;
  previousOwnerId: string;
  newOwnerId: string;
}

export interface HandoverCancelledData {
  satelliteId: number;
}

export interface DualTransmissionViolationData {
  satelliteNoradId: number;
  groundStation1Id: string;
  groundStation2Id: string;
  /** The band where the two uplinks lie on each other, Hz */
  overlap: { lowHz: number; highHz: number };
  detectedAt: number;
}

export interface HpaNoiseAmplificationData {
  groundStationId: string;
  bucMuted: boolean;
  bucOff: boolean;
  detectedAt: number;
}

export interface ProtectedFreqViolationData {
  groundStationId: string;
  /** Human-readable protected band that was jammed */
  protectedBandLabel: string;
  /** Jam waveform center frequency that overlapped the protected band (Hz) */
  jamFrequencyHz: number;
  detectedAt: number;
}

// Simulated Time Event specific interfaces
export interface SimulatedTimeTickData {
  /** Military format datetime string, e.g., "15 MAR 2025 22:05:15" */
  timeFormatted: string;
  /** Unix timestamp in milliseconds */
  timestampMs: number;
}

export interface TimeSkipStartedData {
  /** The wait runs ordinary simulation ticks, so keep the propagation worker in step. */
  runsFixedSteps?: boolean;
  /** Satellite whose AOS the skip is aiming at ('' for an objective wait) */
  satelliteName: string;
  /** Objective wait being skipped ("rain cell"), Phase 27 Q4; absent for a pass skip */
  label?: string;
  /** The operator may stop this skip */
  isCancelable?: boolean;
  /** Scenario-clock timestamp the skip stops at, Unix ms */
  targetMs: number;
  /** Total scenario time the skip will cover, ms */
  totalMs: number;
}

export interface TimeSkipProgressData {
  /** Fraction of the skip completed, 0..1 */
  progress: number;
  /** Scenario-clock time reached so far, Unix ms */
  simNowMs: number;
  /** Scenario time skipped so far, ms */
  skippedMs: number;
  /** Total scenario time the skip covers, ms */
  totalMs: number;
}

export interface TimeSkipEndedData {
  /** False when the skip aborted early (scenario paused, objective failed) */
  isCompleted: boolean;
  /** Scenario time actually skipped, ms */
  skippedMs: number;
}

export enum Events {
  // Antenna events
  ANTENNA_STATE_CHANGED = 'antenna:state:changed',
  ANTENNA_SLEW_COMPLETE = 'antenna:slew:complete',

  // Ground Station events
  GROUND_STATION_STATE_CHANGED = 'ground-station:state:changed',
  ASSET_SELECTED = 'asset:selected',
  SELECTION_CHANGED = 'selection:changed',

  // Transmitter events
  TX_CONFIG_CHANGED = 'tx:config:changed',
  TX_ACTIVE_MODEM_CHANGED = 'tx:activeModem:changed',
  TX_TRANSMIT_CHANGED = 'tx:transmit:changed',
  TX_ERROR = 'tx:error',

  // Receiver events
  RX_CONFIG_CHANGED = 'rx:config:changed',
  RX_ACTIVE_MODEM_CHANGED = 'rx:activeModem:changed',
  RX_SIGNAL_FOUND = 'rx:signal:found',
  RX_SIGNAL_LOST = 'rx:signal:lost',

  // Spectrum Analyzer events
  SPEC_A_CONFIG_CHANGED = 'specA:config:changed',

  // Router events
  ROUTE_CHANGED = 'route:changed',
  STORAGE_ERROR = 'STORAGE_ERROR',

  // Plugin events
  /** Every plugin that loads at start has registered (or failed); fired once per boot */
  PLUGINS_READY = 'plugins:ready',

  // Game loop events
  DOM_READY = 'app:dom-ready',
  /** This event is called every simulation update tick */
  UPDATE = 'app:update',
  /** This event is used for canvas rendering */
  DRAW = 'app:draw',
  SYNC = 'app:sync',
  RF_FE_POWER_CHANGED = 'rf-fe:power:changed',
  RF_FE_BUC_CHANGED = 'rf-fe:buc:changed',
  RF_FE_HPA_CHANGED = 'rf-fe:hpa:changed',
  RF_FE_AGC_CHANGED = 'rf-fe:agc:changed',
  RF_FE_LNB_CHANGED = 'rf-fe:lnb:changed',
  RF_FE_ALARM = 'rf-fe:alarm',
  RF_FE_OMT_CHANGED = 'rf-fe:omt:changed',
  RF_FE_COUPLER_CHANGED = 'rf-fe:coupler:changed',
  RF_FE_FILTER_CHANGED = 'rf-fe:filter:changed',
  RF_FE_NOTCH_FILTER_CHANGED = 'rf-fe:notch-filter:changed',
  RF_FE_GPSDO_CHANGED = 'rf-fe:gpsdo:changed',

  // Objectives events
  OBJECTIVE_ACTIVATED = 'objective:activated',
  OBJECTIVE_COMPLETED = 'objective:completed',
  OBJECTIVE_CONDITION_CHANGED = 'objective:condition:changed',
  /** Dev/authoring telemetry: one event per condition evaluation while enabled (see ObjectivesManager.enableConditionTelemetry). */
  OBJECTIVE_CONDITION_EVALUATED = 'objective:condition:evaluated',
  /** Phase 35 D3: an observation row reads true but its tab is not open; TabbedCanvas pulses that tab's button */
  OBJECTIVE_OBSERVATION_PENDING = 'objective:observation:pending',
  OBJECTIVES_ALL_COMPLETED = 'objectives:all:completed',
  OBJECTIVE_FAILED = 'objective:failed',
  SCENARIO_TIME_EXPIRED = 'scenario:time:expired',
  TIME_PENALTY_APPLIED = 'time:penalty:applied',
  SCENARIO_UNLOCKED = 'scenario:unlocked',

  // Quiz events (for status-check conditions)
  QUIZ_SHOW = 'quiz:show',
  QUIZ_ANSWERED = 'quiz:answered',
  QUIZ_COMPLETED = 'quiz:completed',
  QUIZ_DISMISSED = 'quiz:dismissed',
  QUIZ_PENDING = 'quiz:pending',
  QUIZ_PASSED = 'quiz:passed',

  // Decision events (for decision conditions)
  DECISION_SHOW = 'decision:show',
  DECISION_ANSWERED = 'decision:answered',
  DECISION_GRADED = 'decision:graded',
  DECISION_RESOLVED = 'decision:resolved',
  DECISION_DISMISSED = 'decision:dismissed',
  DECISION_PENDING = 'decision:pending',

  // Hint events (for condition hints with 50% point penalty)
  HINT_REQUESTED = 'hint:requested',
  HINT_SHOWN = 'hint:shown',

  // Progress Save events
  PROGRESS_SAVE_START = 'progress:save:start',
  PROGRESS_SAVE_SUCCESS = 'progress:save:success',
  PROGRESS_SAVE_ERROR = 'progress:save:error',

  // Global Alarm events
  ALARM_STATE_CHANGED = 'alarm:state:changed',

  // Navigation events
  SWITCH_TAB = 'navigation:switch:tab',
  MISSION_OVERVIEW_SELECTED = 'navigation:mission-overview',

  // Weather events
  WEATHER_EVENT_STARTED = 'weather:event:started',
  WEATHER_EVENT_ENDED = 'weather:event:ended',
  WEATHER_MISSION_FAILURE = 'weather:mission:failure',

  // Dialog events
  DIALOG_HISTORY_CHANGED = 'dialog:history:changed',
  DIALOG_DISMISSED = 'dialog:dismissed',

  // Traffic Control / Handover events
  HANDOVER_INITIATED = 'handover:initiated',
  HANDOVER_READY = 'handover:ready',
  HANDOVER_COMPLETE = 'handover:complete',
  HANDOVER_CANCELLED = 'handover:cancelled',
  DUAL_TRANSMISSION_VIOLATION = 'handover:dual-transmission-violation',

  // RF Safety violations
  HPA_NOISE_AMPLIFICATION = 'rf:hpa-noise-amplification',
  PROTECTED_FREQ_VIOLATION = 'rf:protected-freq-violation',

  // Ops Log events
  OPS_LOG_ENTRY_ADDED = 'ops-log:entry:added',
  EQUIPMENT_ACTION = 'ops-log:equipment-action',

  // Simulated Time events
  SIMULATED_TIME_TICK = 'simulated-time:tick',

  // Operator time-skip (fast-forward to the next contact)
  TIME_SKIP_STARTED = 'time-skip:started',
  TIME_SKIP_PROGRESS = 'time-skip:progress',
  TIME_SKIP_ENDED = 'time-skip:ended',

  // Scenario lifecycle events
  SCENARIO_CHANGED = 'scenario:changed',
  /** An orbital satellite's true element set changed (manoeuvre, ephemeris reload). */
  SATELLITE_ELEMENTS_CHANGED = 'satellite:elements:changed',

  // Crypto events
  CRYPTO_STATE_CHANGED = 'crypto:state:changed',
  CRYPTO_KEY_ROTATED = 'crypto:key:rotated',
  CRYPTO_KEY_EXPIRED = 'crypto:key:expired',
  CRYPTO_ZEROIZED = 'crypto:zeroized',

  // Fault injection events
  FAULT_CHANGED = 'fault:changed',
  AUDIT_EVENT_ACKNOWLEDGED = 'audit:event:acknowledged',

  // Campaign 3 ham station (throttled to 4 Hz)
  HAM_STATION_UPDATED = 'ham-station:updated',
}

export interface EventMap {
  [Events.ANTENNA_STATE_CHANGED]: [Partial<AntennaState>];
  [Events.ANTENNA_SLEW_COMPLETE]: [AntennaSlewCompleteData];

  [Events.GROUND_STATION_STATE_CHANGED]: [Partial<GroundStationState>];
  [Events.ASSET_SELECTED]: [{ type: 'ground-station' | 'satellite'; id: string }];
  [Events.SELECTION_CHANGED]: [{ selectedAssetId: string | null; selectedNorad: number | null; pinned: number[] }];

  [Events.RF_FE_POWER_CHANGED]: [Partial<RFFrontEndState>];
  [Events.RF_FE_BUC_CHANGED]: [Partial<BUCState>];
  [Events.RF_FE_HPA_CHANGED]: [Partial<HPAState>];
  [Events.RF_FE_AGC_CHANGED]: [Partial<AGCState>];
  [Events.RF_FE_LNB_CHANGED]: [Partial<LNBState>];
  [Events.RF_FE_OMT_CHANGED]: [Partial<OMTState>];
  [Events.RF_FE_COUPLER_CHANGED]: [Partial<CouplerState>];
  [Events.RF_FE_FILTER_CHANGED]: [Partial<IfFilterBankState>];
  [Events.RF_FE_NOTCH_FILTER_CHANGED]: [Partial<NotchFilterState>];
  [Events.RF_FE_GPSDO_CHANGED]: [Partial<GPSDOState>];
  [Events.RF_FE_ALARM]: [
    {
      unit: number;
      alarms: string[];
    },
  ];

  [Events.TX_CONFIG_CHANGED]: [TxConfigChangedData];
  [Events.TX_ACTIVE_MODEM_CHANGED]: [TxActiveModemChangedData];
  [Events.TX_TRANSMIT_CHANGED]: [TxTransmitChangedData];
  [Events.TX_ERROR]: [TxErrorData];

  [Events.RX_CONFIG_CHANGED]: [RxConfigChangedData];
  [Events.RX_SIGNAL_FOUND]: [RxSignalFoundData];
  [Events.RX_SIGNAL_LOST]: [RxSignalLostData];
  [Events.RX_ACTIVE_MODEM_CHANGED]: [RxActiveModemChangedData];

  [Events.SPEC_A_CONFIG_CHANGED]: [Partial<RealTimeSpectrumAnalyzerState>];

  [Events.ROUTE_CHANGED]: [{ path: string }];

  [Events.STORAGE_ERROR]: [Error];

  [Events.PLUGINS_READY]: [{ loaded: string[]; failed: string[] }];

  [Events.DOM_READY]: [];
  [Events.UPDATE]: [Milliseconds];
  [Events.DRAW]: [Milliseconds];
  [Events.SYNC]: [];

  [Events.OBJECTIVE_ACTIVATED]: [ObjectiveActivatedData];
  [Events.OBJECTIVE_COMPLETED]: [ObjectiveCompletedData];
  [Events.OBJECTIVE_CONDITION_CHANGED]: [ObjectiveConditionChangedData];
  [Events.OBJECTIVE_CONDITION_EVALUATED]: [ObjectiveConditionEvaluatedData];
  [Events.OBJECTIVE_OBSERVATION_PENDING]: [ObjectiveObservationPendingData];
  [Events.OBJECTIVES_ALL_COMPLETED]: [ObjectivesAllCompletedData];
  [Events.OBJECTIVE_FAILED]: [ObjectiveFailedData];
  [Events.SCENARIO_TIME_EXPIRED]: [ScenarioTimeExpiredData];
  [Events.TIME_PENALTY_APPLIED]: [TimePenaltyAppliedData];
  [Events.SCENARIO_UNLOCKED]: [];

  [Events.QUIZ_SHOW]: [QuizShowData];
  [Events.QUIZ_ANSWERED]: [QuizAnsweredData];
  [Events.QUIZ_COMPLETED]: [QuizCompletedData];
  [Events.QUIZ_DISMISSED]: [QuizDismissedData];
  [Events.QUIZ_PENDING]: [QuizPendingData];
  [Events.QUIZ_PASSED]: [QuizPassedData];

  [Events.DECISION_SHOW]: [DecisionShowData];
  [Events.DECISION_ANSWERED]: [DecisionAnsweredData];
  [Events.DECISION_GRADED]: [DecisionGradedData];
  [Events.DECISION_RESOLVED]: [DecisionResolvedData];
  [Events.DECISION_DISMISSED]: [DecisionDismissedData];
  [Events.DECISION_PENDING]: [DecisionPendingData];

  [Events.HINT_REQUESTED]: [HintRequestedData];
  [Events.HINT_SHOWN]: [HintShownData];

  [Events.PROGRESS_SAVE_START]: [ProgressSaveStartData];
  [Events.PROGRESS_SAVE_SUCCESS]: [ProgressSaveSuccessData];
  [Events.PROGRESS_SAVE_ERROR]: [ProgressSaveErrorData];

  [Events.ALARM_STATE_CHANGED]: [AlarmStateChangedData];

  /** `desktop`: sit down at the field laptop and see its desktop rather than an app window */
  [Events.SWITCH_TAB]: [{ tabId: string; desktop?: boolean }];
  [Events.MISSION_OVERVIEW_SELECTED]: [];

  // Weather events
  [Events.WEATHER_EVENT_STARTED]: [WeatherEventData];
  [Events.WEATHER_EVENT_ENDED]: [WeatherEventData];
  [Events.WEATHER_MISSION_FAILURE]: [WeatherMissionFailureData];

  // Dialog events
  [Events.DIALOG_HISTORY_CHANGED]: [];
  [Events.DIALOG_DISMISSED]: [];

  // Handover events
  [Events.HANDOVER_INITIATED]: [HandoverInitiatedData];
  [Events.HANDOVER_READY]: [HandoverReadyData];
  [Events.HANDOVER_COMPLETE]: [HandoverCompleteData];
  [Events.HANDOVER_CANCELLED]: [HandoverCancelledData];
  [Events.DUAL_TRANSMISSION_VIOLATION]: [DualTransmissionViolationData];

  // RF Safety violations
  [Events.HPA_NOISE_AMPLIFICATION]: [HpaNoiseAmplificationData];
  [Events.PROTECTED_FREQ_VIOLATION]: [ProtectedFreqViolationData];

  // Ops Log events
  [Events.OPS_LOG_ENTRY_ADDED]: [OpsLogEntry];
  [Events.EQUIPMENT_ACTION]: [EquipmentActionData];

  // Simulated Time events
  [Events.SIMULATED_TIME_TICK]: [SimulatedTimeTickData];

  // Operator time-skip
  [Events.TIME_SKIP_STARTED]: [TimeSkipStartedData];
  [Events.TIME_SKIP_PROGRESS]: [TimeSkipProgressData];
  [Events.TIME_SKIP_ENDED]: [TimeSkipEndedData];

  // Scenario lifecycle events
  [Events.SCENARIO_CHANGED]: [{ scenarioId: string }];
  [Events.SATELLITE_ELEMENTS_CHANGED]: [{ noradId: number }];

  // Crypto events
  [Events.CRYPTO_STATE_CHANGED]: [CryptoStateChangedData];
  [Events.CRYPTO_KEY_ROTATED]: [CryptoKeyRotatedData];
  [Events.CRYPTO_KEY_EXPIRED]: [CryptoKeyExpiredData];
  [Events.CRYPTO_ZEROIZED]: [CryptoZeroizedData];

  // Fault injection events
  [Events.FAULT_CHANGED]: [{ id: string; action: 'injected' | 'cleared' }];
  [Events.AUDIT_EVENT_ACKNOWLEDGED]: [{ id: string }];
  [Events.HAM_STATION_UPDATED]: [{ stateVersion: number; nowS: number }];
}
