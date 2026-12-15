/**
 * @file experiment-types - Shape of a SignalRange experiment
 * @description An experiment is a station the learner operates freely: no briefing, objectives,
 * quizzes, faults, completion or time limit. Each one is reached by a permanent five-character
 * code (see experiment-code.ts) and is described by one `ExperimentDefinition` in the manifest.
 */

import type { TransmissionRecording } from '@app/ham/audio/station-receiver-audio';
import type { EmitterSchedule, HamStationConfig } from '@app/ham/ham-station-config';
import type { HamMode } from '@app/ham/ham-types';

/** Version of the public metadata JSON (scripts/experiments/export-public.mjs). */
export const EXPERIMENT_SCHEMA_VERSION = 1;

/** Where the experiment opens. `sdr-receiver` is the SDR program on the bench laptop. */
export type ExperimentView = 'sdr-receiver' | 'bench';

/** Receiver state at launch and after every reset. */
export interface ExperimentReceiverPreset {
  /** Device id of the receiver in the station config */
  deviceId: string;
  frequencyHz: number;
  mode: HamMode;
  /** Receive (IF) filter width, Hz */
  filterHz: number;
  /** Display span, Hz */
  spanHz: number;
  /** 0 = open, 10 = tightest */
  squelch: number;
  /** 0..10 */
  volume: number;
}

/**
 * The authored transmission the learner listens to. FM numbers are explicit so the audio
 * model and the companion app read them from here, not from a rule of thumb.
 */
export interface ExperimentTransmission {
  /** Emitter id in the station config */
  id: string;
  label: string;
  frequencyHz: number;
  mode: HamMode;
  /** Spoken text of one repetition */
  text: string;
  /** On-air schedule of one repetition (repeats forever) */
  schedule: EmitterSchedule;
  /** FM peak deviation, Hz */
  peakDeviationHz: number;
  /** Audio passband, Hz */
  audioBandHz: readonly [number, number];
  /**
   * Occupied bandwidth of this transmitter (Carson's rule, 2 x (deviation + highest audio)).
   * It describes the transmitter, not a minimum receive-filter width.
   */
  occupiedBandwidthHz: number;
  /** Recorded passage and caption cues the receiver audio plays (StationReceiverAudio) */
  recording?: TransmissionRecording;
}

/**
 * Values that select one variant of an experiment station (for example cable type and length).
 * Single-variant experiments use an empty object.
 */
export type ExperimentParams = Readonly<Record<string, string | number>>;

/** One selectable parameter, so a launcher or the station can offer and validate choices. */
export interface ExperimentParameterSpec {
  key: string;
  label: string;
  /** Allowed values; the first is never implied, `defaultParams` names the default */
  options: readonly (string | number)[];
}

export interface ExperimentDefinition {
  /** Stable id, also the public metadata id */
  id: string;
  /** Permanent five-character code (normalised form) */
  code: string;
  /** Bumped whenever the authored state changes in a way the companion app must know about */
  revision: number;
  /** Schema of the public metadata this entry is exported with */
  schemaVersion: number;
  title: string;
  /** Ham Lab lab this experiment belongs to */
  labId: string;
  /**
   * Left out of the public metadata the companion app reads, while the code still opens the
   * experiment. For an experiment that has no companion instructions yet.
   */
  unlisted?: boolean;
  /**
   * Builds the whole station config. Must return new objects on every call: launch and reset
   * both call it, and nothing from a previous session may be shared with the next one.
   */
  stationFactory: (params: ExperimentParams) => HamStationConfig;
  /** Parameters `stationFactory` accepts; empty for a single fixed station */
  parameters: readonly ExperimentParameterSpec[];
  defaultParams: ExperimentParams;
  transmissionId: string;
  transmission: ExperimentTransmission;
  receiver: ExperimentReceiverPreset;
  initialView: ExperimentView;
  /** Reset rebuilds everything from the authored definition */
  resetPolicy: 'authored';
  /** Scenario clock start, so sky, time of day and RNG seed are the same each launch */
  scenarioStartDate: string;
  scenarioStartWallTime: string;
  seed: number;
}

/** A code that once named an experiment. It can never be given to another one. */
export interface RetiredExperimentCode {
  code: string;
  /** Id of the experiment that used it */
  id: string;
  /** Shown to a learner who enters it */
  note: string;
}
