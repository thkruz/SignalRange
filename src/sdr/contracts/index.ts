/**
 * @file Standalone SDR contracts (Phase 51, stage 0)
 * @description Three documents that are saved and loaded independently:
 *
 *   Radio Profile      the operator's radio and how they like the receiver set up. Belongs to a person and a device.
 *   RF Environment     what is on the air: physical, recorded and simulated sources, reservations, seeds. Defined in klgs
 *                      (`@klgs/rf-environment`), because it is RF and not SignalRange.
 *   Training Scenario  objectives, instructions, grading and help, pointing at an RF environment. Belongs to a campaign.
 *
 * The standalone receiver loads a radio profile and, optionally, an RF environment. It never needs a training scenario.
 * A training scenario never contains receiver settings beyond the starting point it asks for.
 *
 * Receive only: no document here has a transmit setting. Simulated transmissions exist only inside an RF environment.
 */

import { type ChannelConditions, classifyEnvironment, DEFAULT_GRADING, type EnvironmentKind, type Issue, type RfEnvironment, validateRfEnvironment } from '@klgs/rf-environment';

export type DemodMode = 'wfm' | 'nfm' | 'am' | 'usb' | 'lsb' | 'cw' | 'raw';

/** One receive channel. Levels are in physical units; the UI maps its controls onto these. */
export interface VfoSettings {
  id: string;
  frequencyHz: number;
  mode: DemodMode;
  filterHz: number;
  /** Squelch threshold, dB above the noise in the filter; null = open. */
  squelchDb: number | null;
  /** Audio gain, dB relative to unity. */
  volumeDb: number;
  muted: boolean;
}

export interface Memory {
  name: string;
  frequencyHz: number;
  mode: DemodMode;
  filterHz: number;
  group?: string;
}

export interface RadioProfile {
  schema: 'signalrange-radio-profile/1';
  id: string;
  name: string;
  /** Which receiver, and how it is set. `kind: 'simulated'` needs no hardware. */
  device: {
    kind: 'hackrf' | 'rtlsdr' | 'simulated';
    /** Last digits of the serial, to pick the same device again; never the full serial. */
    serialHint?: string;
    sampleRateHz: number;
    basebandFilterHz?: number;
    /** Gain by stage name, dB. Stages this software locks off (RF amplifier, antenna port power) are not listed. */
    gains: Record<string, number>;
    /** Correction for the device clock, ppm. */
    frequencyCorrectionPpm: number;
    /** A converter between the antenna and the receiver shifts every displayed frequency by this, Hz. */
    converterOffsetHz: number;
  };
  receiver: {
    /** Centre of the received band, Hz. */
    centerFrequencyHz: number;
    vfos: VfoSettings[];
  };
  /** Ids of the calibration profiles (rftk `CalibrationProfile`) to use with this device, in order of preference. */
  calibrationProfileIds: string[];
  memories: Memory[];
  display: {
    fftSize: number;
    averaging: number;
    spanHz: number;
    /** Top of the level scale and its range, dB (dBFS or dBm according to the calibration state). */
    referenceLevelDb: number;
    rangeDb: number;
    waterfallRowsPerSecond: number;
    palette: string;
    /** Outline simulated signals on the spectrum and waterfall. */
    outlineSynthetic: boolean;
  };
}

export type GradingApproach = (typeof DEFAULT_GRADING)[EnvironmentKind];

export interface Objective {
  id: string;
  text: string;
  /** How it is judged. The analytical model stays the source of truth for the authored outcome. */
  check: { type: string; params?: Record<string, number | string | boolean> };
}

export interface TrainingScenario {
  schema: 'signalrange-training-scenario/1';
  id: string;
  title: string;
  /** The RF environment, by id or inline. The same environment can be opened in the standalone receiver. */
  environment: { ref: string } | { inline: RfEnvironment };
  /** Where the receiver starts. Only a starting point: the operator's own profile supplies everything else. */
  start?: { frequencyHz?: number; mode?: DemodMode; filterHz?: number };
  instructions: string[];
  objectives: Objective[];
  grading: {
    /** 'default' takes the approach that fits how the environment is composed. A scenario may be stricter, never looser. */
    approach: 'default' | GradingApproach;
    /** Channel conditions that must be measured as met before anything is graded, by reservation id. */
    conditions: Record<string, ChannelConditions>;
    /** What the student is told when conditions are not met and grading is suspended. */
    suspendedMessage: string;
  };
  assistance: {
    hints: string[];
    /** Training panels shown beside the receiver (captions, reception quality, heard earlier...). */
    panels: string[];
  };
}

const STRICTNESS: GradingApproach[] = ['ungraded', 'adaptive-or-ungraded', 'recorded-conditions', 'controlled-with-validation', 'analytical'];

/** The grading approach in force for a scenario on a given environment. */
export function gradingApproach(scenario: TrainingScenario, env: RfEnvironment): GradingApproach {
  const fallback = DEFAULT_GRADING[classifyEnvironment(env)];
  if (scenario.grading.approach === 'default') return fallback;
  // A scenario cannot claim more certainty than its environment supports
  return STRICTNESS.indexOf(scenario.grading.approach) <= STRICTNESS.indexOf(fallback) ? scenario.grading.approach : fallback;
}

const issue = (level: Issue['level'], path: string, message: string): Issue => ({ level, path, message });

export function validateRadioProfile(p: RadioProfile): Issue[] {
  const out: Issue[] = [];
  if (p.schema !== 'signalrange-radio-profile/1') out.push(issue('error', 'schema', `unknown schema "${String(p.schema)}"`));
  if (!(p.device.sampleRateHz > 0)) out.push(issue('error', 'device.sampleRateHz', 'must be above 0'));
  for (const stage of ['amp', 'bias', 'antennaPower']) {
    if (stage in p.device.gains) out.push(issue('error', `device.gains.${stage}`, 'this stage is locked off and cannot be set from a profile'));
  }
  if (p.receiver.vfos.length === 0) out.push(issue('error', 'receiver.vfos', 'at least one VFO is required'));
  const ids = new Set<string>();
  p.receiver.vfos.forEach((v, i) => {
    if (ids.has(v.id)) out.push(issue('error', `receiver.vfos[${i}].id`, `id "${v.id}" is used twice`));
    ids.add(v.id);
    if (!(v.frequencyHz > 0)) out.push(issue('error', `receiver.vfos[${i}].frequencyHz`, 'must be above 0 Hz'));
    if (!(v.filterHz > 0)) out.push(issue('error', `receiver.vfos[${i}].filterHz`, 'must be above 0 Hz'));
  });
  if (p.device.serialHint && p.device.serialHint.length > 8) out.push(issue('error', 'device.serialHint', 'keep at most the last 8 characters of the serial'));

  return out;
}

export function validateTrainingScenario(s: TrainingScenario, env: RfEnvironment): Issue[] {
  const out: Issue[] = [];
  if (s.schema !== 'signalrange-training-scenario/1') out.push(issue('error', 'schema', `unknown schema "${String(s.schema)}"`));
  if ('inline' in s.environment) out.push(...validateRfEnvironment(s.environment.inline).map((i) => ({ ...i, path: `environment.inline.${i.path}` })));
  else if (s.environment.ref !== env.id) out.push(issue('error', 'environment.ref', `refers to "${s.environment.ref}" but was given "${env.id}"`));
  const reservations = new Set(env.reservations.map((r) => r.id));
  for (const id of Object.keys(s.grading.conditions)) {
    if (!reservations.has(id)) out.push(issue('error', `grading.conditions.${id}`, 'no such reservation in the environment'));
  }
  const approach = gradingApproach(s, env);
  if (s.grading.approach !== 'default' && s.grading.approach !== approach) {
    out.push(issue('warning', 'grading.approach', `"${s.grading.approach}" is not supported by this environment; "${approach}" is used`));
  }
  if (approach === 'controlled-with-validation' && Object.keys(s.grading.conditions).length === 0) {
    out.push(issue('error', 'grading.conditions', 'a graded hybrid exercise must state the channel conditions to verify'));
  }
  if (!s.grading.suspendedMessage) out.push(issue('error', 'grading.suspendedMessage', 'say what the student sees when grading is suspended'));

  return out;
}
