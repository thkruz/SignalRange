/**
 * @file Message protocol between FmReceiverAudio (main thread) and the
 * fm-receiver AudioWorklet processor. Types only.
 */
import type { FmReceiverOptions, FmReceiverParams, FmReceiverStatus } from './fm-receiver-core';

export const FM_RECEIVER_PROCESSOR_NAME = 'signalrange-fm-receiver';

export interface FmInitMessage {
  type: 'init';
  deviationHz: Float32Array;
  peakDeviationHz: number;
  preEmphasis: boolean;
  audioLowHz: number;
  audioHighHz: number;
  params: Partial<FmReceiverParams>;
  options: FmReceiverOptions;
}

export type FmToWorkletMessage =
  | FmInitMessage
  | { type: 'params'; params: Partial<FmReceiverParams> }
  | { type: 'seek'; positionS: number }
  | { type: 'repeat' }
  | { type: 'dispose' };

export interface FmStatusMessage {
  type: 'status';
  status: FmReceiverStatus;
  /** Mean processing time per 128-frame quantum over the last report window, ms. */
  cpuMsPerQuantum: number;
  /** Largest single-quantum processing time in the window, ms (timer resolution permitting). */
  cpuMsMax: number;
}

export type FmFromWorkletMessage = { type: 'ready'; passageS: number; cycleS: number } | FmStatusMessage;
