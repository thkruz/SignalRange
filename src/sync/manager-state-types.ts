/**
 * @file Manager state snapshot types and the collector hook (Phase 35 rt-s24-F4)
 * @description Dependency-free on purpose: sync-manager.ts must not statically
 * import the scenario managers (it lazy-requires SimulationManager to avoid an
 * import cycle), so the managers' snapshot is gathered through a collector that
 * base-page registers once the managers are built. Every field is plain JSON
 * (Maps and Sets are stored as entries arrays) so it rides in the opaque
 * checkpoint state unchanged. Older checkpoints simply lack the field.
 */

import type { SatelliteRunState } from '@app/equipment/satellite/satellite';
import type { AggregatedAlarm } from '@app/events/events';
import type { HamStationState } from '@app/ham/station/station-core';
import type { EvidenceLogState } from '@app/physical/evidence-log';
import type { FieldRecordsState } from '@app/physical/field-records';
import type { PlantEnvironment, PlantState } from '@app/physical/physical-plant-types';
import type { PlantEventState } from '@app/physical/plant-event-controller';
import type { ServiceModelState } from '@app/physical/service-types';
import type { WorkloadRunnerState } from '@app/physical/workload-types';
import type { RngStreamState } from '@app/simulation/rng';
import type { SitePowerSnapshot } from '@app/site3d/faults/power';

export type SpaceEventsSnapshot = { phases: Array<[string, string]> };

export type CommandingSnapshot = {
  dopplerCompEnabled: boolean;
  keyStatus: string;
  keyRotationCompleted: boolean;
  zeroized: boolean;
  commands: Array<{ id: string; status: string; reason?: string; rangeKm?: number; elapsedS?: number }>;
  rangingMeasurements: Array<{ elapsedS: number; rangeKm: number }>;
};

export type WorkingDocumentSnapshot = {
  entries: Array<{ section: string; line: string }>;
  authoredKeys: string[];
};

export type CampaignRunSnapshot = { destroyed: string[]; reviewed: boolean };

export type EventLedgerSnapshot = {
  times: Array<[string, number]>;
  values: Array<[string, number]>;
  seenAccounts: string[];
};

export type SecuritySnapshot = {
  events?: import('@app/security-console/security-console-core').AuditEventConfig[];
  missionStartTimeMs?: number;
  acknowledged: string[];
  accountStatus: Array<[string, string]>;
  reviewed: boolean;
  anchors?: AnchorsSnapshot;
};

export type TransecSnapshot = { mode: string; keyed: boolean };

export type ContactScheduleSnapshot = { assignments: Array<[string, string]> };

export type GnssThreatSnapshot = {
  spoofActive: boolean;
  timeOffsetUs: number;
  referenceMode: string;
  lastElapsedS: number;
  lastOffsetChangeElapsedS: number;
  anchors?: AnchorsSnapshot;
};

/** [objectiveId, mission-elapsed second the anchor went live] */
export type AnchorsSnapshot = Array<[string, number]>;

export type HardwareFaultSnapshot = {
  tripped: string[];
  cleared: string[];
  anchors: AnchorsSnapshot;
  /** Effective state of operator-repairable faults, not merely event history. */
  active?: string[];
};

export type WeatherSnapshot = {
  missionStartTimeMs: number;
  anchors: AnchorsSnapshot;
  events: Array<{ id: string; startTime: number; isActive: boolean; isAwaitingAnchor: boolean }>;
};

export type TelemetrySnapshot = {
  missionStartTimeMs: number;
  elapsedS: number;
  frameAccumulatorS: number;
  frameCount: number;
  /** Part of a lost frame not counted yet (absent in older saves) */
  lostFrames?: number;
  lastFrameElapsedS: number | null;
  values: Array<[string, number]>;
  anchors: AnchorsSnapshot;
};

export type InterferenceSnapshot = { forced: Array<[string, boolean]>; anchors: AnchorsSnapshot };

/** Only the operator-committed margin: the computed C/N values are re-derived every tick */
export type LinkBudgetSnapshot = {
  appliedMarginDb: number | null;
  /** Worksheet entries as typed, by field id (absent in older saves) */
  fields?: Record<string, string>;
  /** Results of the last compute, dB (absent in older saves) */
  computed?: { total: number | null; downlink: number | null; uplink: number | null; composite: number | null };
};

export type InjectedFaultSnapshot = {
  id: string;
  target: string;
  groundStationId: string;
  state: Record<string, unknown>;
  priority: number;
};

export type FaultInjectorSnapshot = { faults: InjectedFaultSnapshot[]; counter: number };

export type DecisionRecordSnapshot = {
  objectiveId: string;
  conditionIndex: number;
  prompt: string;
  attempts: number;
  pointsDeducted: number;
  resolution: { optionIndex: number; label: string; correct: boolean; evidenced: boolean; missingEvidence: string[] };
};

export type DecisionsSnapshot = {
  records: DecisionRecordSnapshot[];
  /** Decisions answered wrong and not settled yet (absent in older saves) */
  open?: Array<{ objectiveId: string; conditionIndex: number; attempts: number; pointsDeducted: number }>;
};

export type QuizProgressSnapshot = { objectiveId: string; conditionIndex: number; attempts: number; pointsDeducted: number; isComplete: boolean };

/** The hints the player took; the penalty follows from them */
export type HintProgressSnapshot = { objectiveId: string; conditionIndex: number };

/** Operator-facing manager state that a checkpoint must carry (v1). */
export interface ManagerStates {
  v: 1;
  /** Place of each random stream (src/simulation/rng.ts) */
  random?: Record<string, RngStreamState>;
  /** By NORAD id */
  satellites?: Record<string, SatelliteRunState>;
  spaceEvents?: SpaceEventsSnapshot;
  commanding?: CommandingSnapshot;
  /** CryptoState, raw (keyLoadedAt is scenario-elapsed mission time) */
  crypto?: Record<string, unknown>;
  workingDocument?: WorkingDocumentSnapshot;
  campaignRun?: CampaignRunSnapshot;
  eventLedger?: EventLedgerSnapshot;
  security?: SecuritySnapshot;
  transec?: TransecSnapshot;
  contactSchedule?: ContactScheduleSnapshot;
  gnssThreat?: GnssThreatSnapshot;
  hardwareFaults?: HardwareFaultSnapshot;
  /** Campaign 3 ham station manager (schema c3-tech-v1) */
  hamStation?: HamStationState;
  /** Phase 38.1 physical plant (PlantState plus the trainer weather override) */
  physicalPlant?: PlantState & {
    weather?: Partial<PlantEnvironment>;
    events?: PlantEventState;
    service?: ServiceModelState;
    evidence?: EvidenceLogState;
    workloads?: WorkloadRunnerState;
    records?: FieldRecordsState;
    terminalApps?: Record<string, unknown>;
  };
  /** Batteries and transfer switches of a station with a power fault */
  sitePower?: SitePowerSnapshot;
  weather?: WeatherSnapshot;
  telemetry?: TelemetrySnapshot;
  alarms?: Array<AggregatedAlarm & { detail?: string }>;
  interference?: InterferenceSnapshot;
  linkBudget?: LinkBudgetSnapshot;
  faultInjector?: FaultInjectorSnapshot;
  decisions?: DecisionsSnapshot;
  /** Quizzes with at least one answer (absent in older saves) */
  quizzes?: QuizProgressSnapshot[];
  /** Absent in older saves */
  hints?: HintProgressSnapshot[];
}

let collector_: (() => ManagerStates | undefined) | null = null;

/** Register (or clear with null) the function that gathers the manager snapshot. */
export function setManagerStateCollector(fn: (() => ManagerStates | undefined) | null): void {
  collector_ = fn;
}

/** Gather the snapshot through the registered collector; undefined when none is registered or it throws. */
export function collectManagerStatesViaHook(): ManagerStates | undefined {
  if (!collector_) {
    return undefined;
  }
  try {
    return collector_();
  } catch {
    return undefined;
  }
}
