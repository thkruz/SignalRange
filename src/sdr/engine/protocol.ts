/**
 * Messages between the page, the I/O worker and the DSP worker of the receiver engine (Phase 51 stage 1).
 *
 * Threads:
 *   page         draws, sends control messages, never touches samples
 *   I/O worker   owns the radio (WebUSB) and hands each block of samples to the DSP worker
 *   DSP worker   runs the rftk WebAssembly pipeline and posts spectra to the page
 *
 * Sample blocks move between workers by transferring their buffer (no copy, no shared memory, so the application needs
 * no cross-origin isolation). The DSP worker acknowledges every block; the I/O worker refuses new blocks while too many
 * are unacknowledged and counts what it refused.
 *
 * Receive only. Nothing here can make a radio transmit.
 */

export type EngineSourceKind = 'hackrf' | 'test-signal';

export interface EngineConfig {
  source: EngineSourceKind;
  sampleRateHz: number;
  centerFrequencyHz: number;
  lnaGainDb: number;
  vgaGainDb: number;
  /** Bytes per USB bulk read. */
  transferBytes: number;
  /** USB bulk reads kept queued. */
  transfersInFlight: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  source: 'hackrf',
  sampleRateHz: 8_000_000,
  centerFrequencyHz: 100_000_000,
  lnaGainDb: 16,
  vgaGainDb: 16,
  transferBytes: 262_144,
  transfersInFlight: 4,
};

/** Bins in the wideband spectrum the DSP worker posts. */
export const SPECTRUM_FFT = 4096;

/** Most blocks allowed to wait for the DSP worker before the I/O worker refuses new ones. */
export const MAX_BLOCKS_WAITING = 8;

/** What the I/O worker knows about lost samples. `null` always means "cannot be observed", never zero. */
export interface IoContinuity {
  /** Samples handed to the DSP worker, decimal string (exceeds 2^53 in long sessions). */
  samplesDelivered: string;
  /** Samples refused because the DSP worker was too far behind, decimal string. */
  applicationLostSamples: string;
  blocksSent: number;
  blocksRefused: number;
  /** Most blocks ever waiting for the DSP worker at once. */
  maxBlocksWaiting: number;
  /** Time from the first block to the latest, ms, by this computer's clock. */
  elapsedMs: number;
  /** Samples between the first block and the latest (excludes the first block itself). */
  samplesSinceFirst: number;
  transfers: number;
  transportFailures: number;
  shortTransfers: number;
  countersSupported: boolean | null;
  deviceOverrunEvents: number | null;
  deviceLongestOverrunBytes: number | null;
  deviceSentMinusHostBytes: number | null;
  deviceError: number | null;
  counterReadFailures: number;
  /** Stream breaks for any reason (loss, retune, restart). */
  discontinuities: number;
}

export interface SourceInfo {
  label: string;
  board?: string;
  firmware?: string;
  sampleRateHz: number;
  centerFrequencyHz: number;
}

export type IoCommand =
  | { type: 'attach'; port: MessagePort }
  | { type: 'start'; config: EngineConfig }
  | { type: 'stop' }
  | { type: 'retune'; centerFrequencyHz: number }
  | { type: 'gain'; lnaGainDb: number; vgaGainDb: number };

export type IoEvent =
  | { type: 'started'; info: SourceInfo }
  | { type: 'status'; continuity: IoContinuity }
  | { type: 'stopped'; continuity: IoContinuity }
  | { type: 'retuned'; centerFrequencyHz: number }
  | { type: 'failed'; message: string; deviceGone: boolean; continuity: IoContinuity | null };

/** I/O worker to DSP worker. */
export type BlockMessage =
  | { type: 'reset'; sampleRateHz: number; centerFrequencyHz: number; newSession: boolean }
  | { type: 'block'; seq: number; buffer: ArrayBuffer; byteOffset: number; bytes: number; startSample: string; discontinuity: boolean };

/** DSP worker to I/O worker. */
export interface BlockAck {
  type: 'ack';
  seq: number;
}

export type DspCommand = { type: 'attach'; port: MessagePort } | { type: 'init'; wasmBaseUrl: string };

export interface DspStats {
  blocks: number;
  /** Blocks that took longer to process than the signal time they hold. Late, not lost. */
  lateBlocks: number;
  msMean: number;
  msMax: number;
  /** Processing time over signal time, mean since start. */
  fractionOfRealTime: number;
  spectraPosted: number;
  /** Gaps between the sample indices of consecutive blocks. */
  indexGaps: number;
}

export type DspEvent =
  | { type: 'ready'; variant: 'wasm' | 'wasm-simd' }
  | { type: 'error'; message: string }
  | { type: 'spectrum'; seq: number; dbfs: Float32Array; centerFrequencyHz: number; sampleRateHz: number; lastSample: string }
  | { type: 'stats'; stats: DspStats };
