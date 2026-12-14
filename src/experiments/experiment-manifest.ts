/**
 * @file experiment-manifest - Every experiment this build knows, and every code ever retired
 * @description Source of truth for experiment codes. The public metadata the companion app ships
 * (scripts/experiments/export-public.mjs) is generated from this list.
 *
 * Rules:
 * - A code is permanent. Never change the code of an entry; never reuse a code.
 * - Removing an experiment moves its code to RETIRED_EXPERIMENT_CODES, where it stays forever.
 * - Bump `revision` when the authored state changes in a way the companion app must know about.
 */

import type { ExperimentDefinition, RetiredExperimentCode } from './experiment-types';
import { fmVoiceReceiveBandwidth } from './fm-voice-receive-bandwidth';
import { openBenchAntennas } from './open-bench-antennas';

export const ACTIVE_EXPERIMENTS: readonly ExperimentDefinition[] = [fmVoiceReceiveBandwidth, openBenchAntennas];

export const RETIRED_EXPERIMENT_CODES: readonly RetiredExperimentCode[] = [];
