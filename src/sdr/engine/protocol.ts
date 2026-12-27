/**
 * Messages between the page, the I/O worker, the DSP worker and the audio worklet of the receiver engine (Phase 51).
 *
 * Threads:
 *   page           draws, sends control messages, never touches samples
 *   I/O worker     runs the simulated receiver and hands each block of samples to the DSP worker
 *   DSP worker     runs the rftk WebAssembly pipeline: wideband spectrum for the page, one channel through a demodulator
 *   audio worklet  receives demodulated audio straight from the DSP worker and plays it at the sound card's own rate
 *
 * Sample blocks move between workers by transferring their buffer (no copy, no shared memory, so the application needs
 * no cross-origin isolation). The DSP worker acknowledges every block; the I/O worker refuses new blocks while too many
 * are unacknowledged and counts what it refused. Audio goes worker to worklet over its own port, so in Chromium a busy
 * page does not interrupt sound. WebKit passes these messages through the page's main thread all the same: a page that
 * is busy for longer than the audio buffer holds is heard there. So keep the page's tasks short while the receiver runs.
 *
 * Receive only. Nothing here can make a radio transmit.
 */
import type { DemodMode } from '@rftk/demod';
import type { ProgrammeTracks } from './sim/sim-programme';
import type { SimRadioScene, VirtualTransmitter } from './sim/sim-scene';

export type EngineSourceKind = 'hackrf' | 'rtlsdr' | 'test-signal';

/**
 * Range of centre frequencies the wideband receiver accepts, Hz (1 MHz to 6 GHz). Defined once
 * here: the page checks typed frequencies against it and the I/O worker clamps the centre to it, so a tuning outside
 * the range can never end a session.
 */
export const RX_CENTRE_MIN_HZ = 1_000_000;
export const RX_CENTRE_MAX_HZ = 6_000_000_000;

/** A centre frequency the radio will take: a whole number of Hz, held to the range above (NaN becomes the minimum, infinity the nearer end). */
export function clampRxCentreHz(hz: number): number {
  return Number.isNaN(hz) ? RX_CENTRE_MIN_HZ : Math.min(RX_CENTRE_MAX_HZ, Math.max(RX_CENTRE_MIN_HZ, Math.round(hz)));
}

export interface EngineConfig {
  source: EngineSourceKind;
  sampleRateHz: number;
  centerFrequencyHz: number;
  lnaGainDb: number;
  vgaGainDb: number;
  /** Bytes in one sample block. */
  transferBytes: number;
  /** USB SDR tuner gain, dB (one of the table steps) or 'auto'. Unused by other sources. */
  tunerGainDb?: number | 'auto';
  /** Test signal only: the frequency its stations are placed from. Defaults to the centre frequency. */
  testReferenceHz?: number;
  /**
   * The simulated receiver (virtual stations through the front-end model, 8-bit samples on this computer's clock); needed
   * by every source except the test signal. The programme audio comes first with `sim-programme`.
   */
  simulated?: {
    seed: number;
    /** Stations on the air; absent = the sandbox scene. */
    scene?: SimRadioScene;
    /** The player's frequency correction, ppm */
    ppm?: number;
  };
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  source: 'hackrf',
  sampleRateHz: 8_000_000,
  centerFrequencyHz: 100_000_000,
  lnaGainDb: 16,
  vgaGainDb: 16,
  transferBytes: 262_144,
};

/** Bins in the wideband spectrum the DSP worker posts. */
export const SPECTRUM_FFT = 4096;

/** Most blocks allowed to wait for the DSP worker before the I/O worker refuses new ones. */
export const MAX_BLOCKS_WAITING = 8;

/** Complex sample rate of the channel handed to the demodulator, Hz. The wideband rate must be a whole multiple. */
export const CHANNEL_RATE_HZ = 500_000;
/** Rate of demodulated audio leaving the DSP worker, Hz. The worklet resamples it to the sound card's rate. */
export const AUDIO_RATE_HZ = 50_000;
/** FFT length of the zoom spectrum taken from the channel stream: 122 Hz bins at 500 kHz. */
export const ZOOM_FFT = 4096;

// ---- stream breaks -------------------------------------------------------------------------------------------------

/**
 * Why the sample stream is not continuous at some point.
 *
 * - `start`             the first block of a session: nothing came before it
 * - `application-loss`  this software dropped samples (the DSP worker was too far behind and a block was refused)
 * - `retune`            the hardware centre frequency changed: samples before and after are different signals
 * - `disconnect`        the receiver stopped with an error
 * - `source-stall`      the built-in test source or the simulated radio fell behind its own clock and skipped ahead
 */
export type DiscontinuityCause = 'start' | 'application-loss' | 'retune' | 'disconnect' | 'source-stall';

/** How far `lostSamples` can be trusted. */
export type LossSizeKind = 'exact' | 'upper-bound' | 'none' | 'unknown';

/** One break in the sample stream, with everything that is known about it. Unknown is `null`, never zero. */
export interface Discontinuity {
  /** Counts up from 1 within a session. */
  id: number;
  cause: DiscontinuityCause;
  /** When this software learned of it, ms since the epoch (this computer's clock). */
  detectedAtMs: number;
  /**
   * The break lies between these two indices of the delivered stream (decimal strings: they exceed 2^53 in long
   * sessions). Equal when the position is known exactly: the break is immediately before that sample.
   */
  firstSample: string;
  lastSample: string;
  /** The same interval by this computer's clock, ms since the epoch. `latestMs - earliestMs` is the timing uncertainty. */
  earliestMs: number;
  latestMs: number;
  /** True when the break sits at a known block boundary, so processing state was reset there. */
  positionKnown: boolean;
  /** Samples missing from the stream at the break, as far as it is known. */
  lostSamples: number | null;
  lostSamplesKind: LossSizeKind;
  /** Hardware centre before and after, for a retune. */
  fromHz?: number;
  toHz?: number;
  /** Plain words for a log line. */
  detail: string;
}

/** Breaks kept by the page for the display and for recordings. Older ones are dropped, and counted. */
export const MAX_DISCONTINUITIES_KEPT = 512;

/** What the I/O worker knows about lost samples. */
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
  /**
   * Fraction (0 to 1) of the 8-bit sample values at full scale (-128 or 127) in the blocks seen since the previous
   * status report, or null before any block. Counted in the I/O worker on the raw block. Optional for old readings.
   */
  fullScaleFraction?: number | null;
  /** Simulated radio only: compute per block in the I/O worker, ms (scene rendering and the front-end model). */
  simCost?: { sceneMs: number; frontendMs: number; blockMs: number; recentMs?: number; slow?: boolean } | null;
  /** Stream breaks by cause since the session started (the `start` break itself is not counted). */
  breaks: Record<DiscontinuityCause, number>;
}

export const NO_BREAKS: Record<DiscontinuityCause, number> = {
  start: 0,
  'application-loss': 0,
  retune: 0,
  disconnect: 0,
  'source-stall': 0,
};

export interface SourceInfo {
  label: string;
  sampleRateHz: number;
  centerFrequencyHz: number;
}

export type IoCommand =
  | { type: 'attach'; port: MessagePort }
  | { type: 'start'; config: EngineConfig }
  | { type: 'stop' }
  | { type: 'retune'; centerFrequencyHz: number }
  | { type: 'gain'; lnaGainDb: number; vgaGainDb: number }
  | { type: 'tuner-gain'; tunerGainDb: number | 'auto' }
  /**
   * Antenna term per simulated station, dB, by station id (the bench's antenna and feed, see ham/rf/station-antenna-term.ts).
   * Simulated radio only; may arrive before `start` and is kept for it. The renderer ramps changes over about 50 ms.
   */
  /** Simulated radio only: the player's frequency correction, ppm */
  | { type: 'sim-ppm'; ppm: number }
  | { type: 'station-terms'; terms: Record<string, number>; programmeTimeS?: number }
  /** Programme audio for the simulated radio's stations: mono samples at `audioRateHz`, sent before its `start`. */
  | { type: 'sim-programme'; samples: Float32Array; audioRateHz: number }
  /** A port to the simulated radio's programme builder worker (sim-programme-builder.ts), made by the page. */
  | { type: 'sim-builder'; port: MessagePort };

export type IoEvent =
  | { type: 'started'; info: SourceInfo }
  | { type: 'status'; continuity: IoContinuity }
  | { type: 'stopped'; continuity: IoContinuity }
  | { type: 'retuned'; centerFrequencyHz: number }
  | { type: 'discontinuity'; discontinuity: Discontinuity }
  | { type: 'failed'; message: string; continuity: IoContinuity | null };

/** I/O worker to DSP worker. */
export type BlockMessage =
  | { type: 'reset'; sampleRateHz: number; centerFrequencyHz: number; newSession: boolean /** Absent means cs8 */; format?: 'cs8' | 'cu8' }
  | { type: 'end' }
  | {
      type: 'block';
      seq: number;
      buffer: ArrayBuffer;
      byteOffset: number;
      bytes: number;
      startSample: string;
      /** When the block reached the I/O worker, ms since the epoch. Its last sample is at most this old. */
      arrivedAtMs: number;
      /**
       * Breaks learned since the previous block. One with `positionKnown` sits immediately before this block's first
       * sample; the others happened somewhere earlier and are carried for the record only.
       */
      breaks: Discontinuity[];
    };

/** DSP worker to I/O worker. */
export interface BlockAck {
  type: 'ack';
  seq: number;
}

/** The one receiver channel: where it listens and how it demodulates. */
export interface VfoSettings {
  /** Absolute frequency, Hz. */
  frequencyHz: number;
  mode: DemodMode;
  /** Channel bandwidth, Hz; null for the mode's default. */
  bandwidthHz: number | null;
  /** False silences the channel and stops its processing. */
  enabled: boolean;
  /** The channel is demodulated and measured but its audio goes nowhere (a mission reads the receiver with the sound off). */
  muted?: boolean;
  /** Squelch slider position, 0 to 10: dB above the channel noise is 2 per step; 0 or absent is off (always open). */
  squelch?: number;
}

export type DspCommand =
  | { type: 'attach'; port: MessagePort }
  | { type: 'init'; wasmBaseUrl: string }
  | { type: 'audio-port'; port: MessagePort | null }
  | { type: 'vfo'; vfo: VfoSettings }
  | { type: 'scene'; scene: SceneSettings }
  | { type: 'scene-programme'; tracks: ProgrammeTracks }
  | SceneAudioCommand;

/**
 * Programme audio for one simulated station, or its removal. Kept out of SceneSettings so that stays small and
 * comparable: the samples travel once, by transfer, and the engine client re-sends them after a worker restart.
 */
export type SceneAudioCommand = { type: 'scene-audio'; id: string; audioRateHz: number; samples: Float32Array; label: string } | { type: 'scene-audio'; id: string; samples: null };

/**
 * The rate the page resamples programme audio to. 48 kHz is the sound card's usual rate, covers the 15 kHz of
 * broadcast FM audio with room, and is far below every stream rate in use, so one fixed value keeps the contract simple.
 */
export const SCENE_AUDIO_RATE_HZ = 48_000;
/** Longest clip kept, seconds; a longer one is cut and the status says so. 120 s of mono float is under 23 MB. */
export const SCENE_AUDIO_MAX_SECONDS = 120;
/** Peak deviation of broadcast FM, Hz, used for a station that carries audio. */
export const SCENE_AUDIO_DEVIATION_HZ = 75_000;
/** Audio bandwidth of broadcast FM, Hz, used in Carson's rule for such a station. */
export const SCENE_AUDIO_BANDWIDTH_HZ = 15_000;

// ---- scene: what the receiver hears --------------------------------------------------------------------------------

/**
 * One simulated FM station. It is defined by its place on the air (absolute frequency) and in scene time (the master
 * sample count), never by the tuning: it is where it is whether or not the receiver is listening, and a hardware
 * retune does not move it.
 */
export interface SceneTransmitter {
  id: string;
  enabled: boolean;
  /** Carrier, Hz absolute. */
  frequencyHz: number;
  /** Carrier level in the stream, dB relative to full scale. Used when `SceneSettings.frontEnd` is absent (wideband receiver, test signal). */
  levelDbfs: number;
  /**
   * Carrier level at the antenna port, dBm. With `SceneSettings.frontEnd` set, this wins over `levelDbfs`: the stream
   * level follows the tuner gain like a real station (sim/hybrid-level.ts).
   */
  levelDbm?: number;
  /** Peak deviation and modulating tone, Hz. */
  deviationHz: number;
  toneHz: number;
  /** Programme audio loaded for this station (label and length only; the samples are sent apart). Absent or null: the tone. */
  audio?: { label: string; seconds: number } | null;
}

/** The contributors to the composite stream. Each switches on and off alone; none restarts the engine. */
export interface SceneSettings {
  /**
   * The radio's (or the test source's) own samples. Off, the master grid keeps running on the radio's clock with its
   * samples replaced by simulated front-end noise, so simulated stations stay on the same timeline.
   */
  hardwareEnabled: boolean;
  transmitters: SceneTransmitter[];
  /** USB SDR front end behind the stream: set, simulated stations follow its tuner gain. Absent: levels are fixed dBFS. */
  frontEnd?: SceneFrontEnd;
  /** Stations from the simulated radio's own definitions and generator (sim-scene.ts), levels in dBm; need `frontEnd` and programme tracks. */
  virtualStations?: VirtualTransmitter[];
  /** What the bench's antenna and feed do to the stations (see SceneAntenna). Absent: stations render as defined. */
  antenna?: SceneAntenna;
}

/**
 * The in-game antenna's modelled change, from the bench. `stationTermsDb` is added to each virtual station's level by id
 * (the per-station gain table; ramped in the renderer, never recomputed per sample).
 */
export interface SceneAntenna {
  stationTermsDb: Record<string, number>;
}

/** The tuner state a gain-tracking scene needs. */
export interface SceneFrontEnd {
  radio: 'rtlsdr-v3';
  /** The tuner gain step in dB, or 'auto' (tuner AGC: the step is unknown). */
  tunerGainDb: number | 'auto';
}

/** The tuned channel must fit inside this distance of the first conversion's centre, Hz. */
export const COARSE_SPAN_HZ = 110_000;

export const DEFAULT_SCENE: SceneSettings = { hardwareEnabled: true, transmitters: [] };

export interface SceneStatus {
  hardwareEnabled: boolean;
  /** Present when simulated stations follow the tuner gain: what their level rests on, in words. */
  levelModel?: { gainDb: number; gainAssumed: boolean; calibrated: boolean; note: string };
  transmitters: {
    id: string;
    enabled: boolean;
    /** True while it is being added to the stream. */
    rendering: boolean;
    /** Why it is not, in plain words; empty while rendering. */
    reason: string;
    frequencyHz: number;
    /** Level in the stream now, dBFS (follows the gain when `levelModel` is present). */
    levelDbfs: number;
    /** Antenna-port level, dBm, when the station is specified that way. */
    levelDbm?: number;
    /** Programme audio state; null when none was sent. loaded is true while it is what the station transmits. */
    audio: { loaded: boolean; label: string; seconds: number; cut: boolean; reason: string; peakDeviationHz: number } | null;
  }[];
}

/** Processing time of one stage per block, ms, since the session started. */
export interface CostStats {
  mean: number;
  p95: number;
  p99: number;
  max: number;
}

export interface DspStats {
  blocks: number;
  /** Blocks that took longer to process than the signal time they hold. Late, not lost. */
  lateBlocks: number;
  msMean: number;
  msMax: number;
  /** Processing time over signal time, mean since start. */
  fractionOfRealTime: number;
  /** Signal time in one block, ms: divide a cost by this for its fraction of real time. */
  blockSignalMs: number;
  /** Whole block, then its parts. `compose` builds the composite stream: radio samples to float plus the simulated stations. */
  total: CostStats;
  compose: CostStats;
  spectrum: CostStats;
  channel: CostStats;
  demod: CostStats;
  spectraPosted: number;
  /** Gaps between the sample indices of consecutive blocks that no break explained. */
  indexGaps: number;
  receiver: ChannelStatus;
  scene: SceneStatus;
}

export interface ChannelStatus {
  /** Frequency of the last processed block. The requested VFO may already have moved. */
  measuredHz: number | null;
  /** True while the channel is producing audio. */
  active: boolean;
  /** Why it is not, in plain words; empty while active. */
  reason: string;
  mode: DemodMode | null;
  bandwidthHz: number;
  /** Centre of the fixed first conversion, Hz absolute. The channel is re-centred only when the tuning leaves its span. */
  coarseHz: number;
  /** Times the first conversion was rebuilt since the session started (each one restarts the channel filter). */
  recentres: number;
  /** Power in the channel filter, dB relative to full scale. */
  powerDbfs: number;
  /** Delay through the channel and demodulator filters, ms. */
  filterDelayMs: number;
  audioSamplesSent: number;
  /** True while the squelch passes audio (always true with the squelch off). */
  squelchOpen: boolean;
  /** Squelch opening threshold, dBFS (channel noise plus the slider's dB); null with the squelch off. */
  squelchThresholdDbfs: number | null;
  /** Noise in the channel bandwidth, dBFS: the figure the squelch uses (same arithmetic); null with no channel. */
  noiseDbfs: number | null;
  /**
   * True when `noiseDbfs` rests on a measured floor (or, with the radio's contribution off, on the exact stand-in
   * noise level). False while it is the default figure: the squelch then stays open and the page can say "measuring".
   */
  noiseMeasured: boolean;
}

export type DspEvent =
  | { type: 'ready'; variant: 'wasm' | 'wasm-simd' }
  | { type: 'error'; message: string }
  | { type: 'spectrum'; seq: number; dbfs: Float32Array; centerFrequencyHz: number; sampleRateHz: number; lastSample: string; atMs: number }
  /**
   * A finer spectrum of the band around the receiver's first conversion (the decimated channel stream), for views
   * zoomed in past what the wideband bins can show. Valid within `usableHalfHz` of `centerFrequencyHz`: beyond that the
   * channel filter has rolled off.
   */
  | { type: 'zoom-spectrum'; dbfs: Float32Array; centerFrequencyHz: number; sampleRateHz: number; usableHalfHz: number; atMs: number }
  | { type: 'stats'; stats: DspStats };

// ---- audio ---------------------------------------------------------------------------------------------------------

/** DSP worker to audio worklet. */
export type AudioMessage =
  | {
      type: 'audio';
      /** Mono samples at `rateHz`; the buffer is transferred. */
      samples: Float32Array;
      rateHz: number;
      /** When the radio block these samples came from reached this computer, ms since the epoch. */
      arrivedAtMs: number;
      /** Age of the oldest sample in that block when it arrived, ms (the block's own length). */
      blockMs: number;
      /** True when these samples do not follow the previous ones (retune, loss, mode change): fade, do not click. */
      afterBreak: boolean;
      /** Number of the radio block, and when the DSP worker began it and sent this, ms since the epoch */
      seq: number;
      startedAtMs: number;
      sentAtMs: number;
    }
  | { type: 'flush' };

/** The last blocks before the audio ran dry or was trimmed. `atMs` is on the sound card's clock, the others on the workers'. */
export interface AudioIncident {
  kind: 'dry' | 'trim';
  holdMs: number;
  blocks: { seq: number; arrivedAtMs: number; startedAtMs: number; sentAtMs: number; atMs: number; occupancyMs: number }[];
}

/** Page to audio worklet. */
export type AudioControl = { type: 'port'; port: MessagePort } | { type: 'volume'; gain: number } | { type: 'target'; targetMs: number } | { type: 'reset-stats' };

/** Audio worklet to page, a few times a second. */
export interface AudioStats {
  type: 'stats';
  /** Sound card rate, Hz. */
  outputRateHz: number;
  state: 'idle' | 'filling' | 'playing';
  /** Audio waiting to be played, ms: now, and lowest, mean and highest since the previous report. */
  occupancyMs: number;
  occupancyMinMs: number;
  occupancyMeanMs: number;
  occupancyMaxMs: number;
  targetMs: number;
  /** Resampling correction in force, parts per million (positive plays faster to drain the buffer). */
  correctionPpm: number;
  /** Times the buffer ran dry while audio was expected, and times it overflowed and was trimmed. Application faults. */
  underruns: number;
  overruns: number;
  /** Samples dropped by overflow trims. */
  droppedSamples: number;
  /** Output frames rendered with signal, and with silence because nothing was buffered. */
  framesPlayed: number;
  framesSilent: number;
  /** Fades applied at stream breaks. */
  breaksFaded: number;
  /**
   * Longest wait between consecutive audio blocks since the statistics were reset, ms: between their arrivals from the
   * radio (a stall before this software), and between their arrivals at the audio buffer (on the sound card's clock,
   * 2.7 ms steps). The second minus the first is delay added by processing and hand-off. A block is 16.4 ms.
   */
  sourceGapMaxMs: number;
  arrivalGapMaxMs: number;
  /** The latest eight */
  incidents: AudioIncident[];
  /**
   * Latest latency probe: a block that arrived at `arrivedAtMs` started playing at context frame `playedAtFrame`.
   * Null until one has played.
   */
  probe: { arrivedAtMs: number; blockMs: number; playedAtFrame: number } | null;
  /** Context frame when this report was made. */
  frame: number;
}
