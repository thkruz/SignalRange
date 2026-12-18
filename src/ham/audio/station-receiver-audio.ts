/**
 * @file station-receiver-audio - What a station receiver sounds like
 * @description Connects a receiver in the ham station simulation to the FM receiver audio
 * (FmReceiverAudio). It reads the radio settings, the station wiring and the simulated
 * reception, derives the receiver audio parameters and pushes them to the audio worklet.
 * The same fitted model (fm-intelligibility.ts) scores the simulated reception, so what the
 * learner hears and what the simulation grades agree.
 *
 * Parameter mapping (see deriveStationReceiverParams):
 * - Tuning offset: tuned frequency (RIT included) minus the transmission carrier.
 * - Filter width: the radio's demodulator filter.
 * - C/N0: received power minus noise density from the simulated reception, the same number the
 *   reception model scores. While the transmission is between repetitions the last value is kept.
 * - Signal present: the radio is energized (an SDR also needs its USB host powered), the RF path
 *   from the antenna port is unbroken and ends at an antenna, and the transmission has been heard.
 * - Squelch 0..10: the reception model's threshold (squelchThresholdDbm) expressed in dB above the
 *   noise in the filter, so the audio squelch opens where the simulated one does. 0 is open.
 * - Volume 0..10: linear, 0..1 (the player's voice volume in AudioPreferences applies on top).
 * - Silence (volume 0, no signal): radio not energized, mode not FM, or the radio is missing.
 *   With power and FM but no antenna the speaker hisses as a real set does with squelch open.
 *
 * The open-squelch hiss is capped in the receiver core (HISS_CAP_DB): with no signal it is no
 * louder than normal speech at the same volume, and it still rises with filter width.
 *
 * Lifecycle: start() is idempotent and never leaves two receivers playing; dispose() stops audio,
 * closes the audio context and drops every subscription, and a later start() works again. The
 * audio pauses while SimClock holds any pause reason (game menu, scenario pause, hidden tab).
 */

import { EventBus } from '@app/events/event-bus';
import { Events } from '@app/events/events';
import type { RadioSettings, ReceptionResult } from '@app/ham/ham-types';
import { defaultNoiseFigureDb } from '@app/ham/radio/link-model';
import { powerRatioToDbSafe } from '@app/ham/radio/noise-sources';
import { rxTunedHz } from '@app/ham/radio/radio-settings';
import { squelchThresholdDbm } from '@app/ham/radio/reception-model';
import { type PauseReason, SimClock, type SimClockChange } from '@app/simulation/sim-clock';
import { type CaptionCue, CaptionTrack } from './caption-track';
import { FmReceiverAudio, type FmReceiverAudioOptions, type SpeechSource } from './fm-receiver-audio';
import type { FmReceiverParams } from './fm-receiver-core';
import { createReceiverContext, FM_IQ_SAMPLE_RATE } from './receiver-context';

/** A recorded transmission and its caption cues (seconds into the recording). */
export interface TransmissionRecording {
  url: string;
  captions: readonly CaptionCue[];
}

/** The transmission a station receiver listens to. */
export interface StationTransmission {
  /** Emitter id in the station config (reception results carry it as emitterId) */
  emitterId: string;
  carrierHz: number;
  recording: TransmissionRecording;
  /** On-air schedule; the recording loops on the same period and starts in phase with it */
  schedule?: { periodS: number; onS: number; offsetS: number };
  /** Emitter startS, s (default 0) */
  startS?: number;
}

/** The station queries the controller needs (HamStationManager satisfies it). */
export interface StationReceiverSource {
  readonly nowS: number;
  radio(deviceId: string): Readonly<RadioSettings> | undefined;
  energized(deviceId: string): boolean;
  rfPath(deviceId: string, freqMHz: number): { valid: boolean; termination: string };
  liveReception(deviceId: string): readonly ReceptionResult[];
  device(deviceId: string): { kind: string } | undefined;
}

/** What the controller drives (FmReceiverAudio satisfies it). */
export interface ReceiverAudioHandle {
  readonly passageS: number;
  readonly isDisposed: boolean;
  setParams(update: Partial<FmReceiverParams>): void;
  repeatPassage(): void;
  seek(positionS: number): void;
  currentCaption(): CaptionCue | null;
  /** Last status the audio reported (FmReceiverAudio); positionS is seconds into the loop */
  readonly status?: { positionS: number } | null;
  onCaption(listener: (cue: CaptionCue | null) => void): () => void;
  dispose(): void;
}

export interface StationReceiverAudioDeps {
  /** Audio context factory; null skips context creation (tests). Called synchronously in start(). */
  createContext?: () => AudioContext | null;
  loadRecording?: (url: string, ctx: AudioContext | null) => Promise<SpeechSource>;
  startAudio?: (source: SpeechSource, params: Partial<FmReceiverParams>, options: FmReceiverAudioOptions) => Promise<ReceiverAudioHandle>;
  /** Calls the listener whenever station state changes; returns an unsubscribe */
  subscribeStation?: (listener: () => void) => () => void;
  clock?: { onChange(listener: (change: SimClockChange) => void): () => void; isPaused(reason: PauseReason): boolean };
  /** Page teardown hook; returns an unsubscribe. Default: window pagehide. */
  onPageHide?: (listener: () => void) => () => void;
}

/** Derived receiver audio parameters plus the C/N0 seen (null when the emitter was not heard). */
export interface StationReceiverDerivation {
  params: FmReceiverParams;
  cn0DbHz: number | null;
}

const PAUSE_REASONS: readonly PauseReason[] = ['scenario', 'quiz', 'hidden', 'loading', 'menu'];
/** Squelch set above 0 never reads as fully open in the audio (the simulated one needs a signal). */
const MIN_CLOSED_SQUELCH_DB = 0.5;

/** Noise density at the receiver from a reception result, or the device default (kTB + NF). */
function noiseDensityFor(results: readonly ReceptionResult[], kind: string | undefined): number {
  for (const r of results) {
    if (r.noiseDensityDbmHz !== undefined && Number.isFinite(r.noiseDensityDbmHz)) {
      return r.noiseDensityDbmHz;
    }
  }

  return -174 + defaultNoiseFigureDb(kind === 'sdr' ? 'sdr' : 'handheld');
}

/**
 * Receiver audio parameters for one receiver and one transmission. Pure: `lastCn0DbHz` is the
 * C/N0 remembered from an earlier repetition, used while the emitter is between repetitions.
 */
export function deriveStationReceiverParams(
  station: StationReceiverSource,
  deviceId: string,
  tx: StationTransmission,
  lastCn0DbHz: number | null = null,
  paused = false
): StationReceiverDerivation {
  const settings = station.radio(deviceId);
  const silent: FmReceiverParams = { tuningOffsetHz: 0, filterWidthHz: settings?.filterHz ?? 15000, cn0DbHz: -Infinity, squelchDb: 0, volume: 0, signalPresent: false, paused };
  if (!settings || settings.mode !== 'FM' || !station.energized(deviceId)) {
    return { params: silent, cn0DbHz: lastCn0DbHz };
  }
  const tunedHz = rxTunedHz(settings);
  const filterHz = Math.max(1, settings.filterHz);
  const results = station.liveReception(deviceId);
  const n0 = noiseDensityFor(results, station.device(deviceId)?.kind);
  const path = station.rfPath(deviceId, tunedHz / 1e6);
  const antenna = path.valid && path.termination === 'antenna';

  let cn0: number | null = lastCn0DbHz;
  const heard = results.find((r) => (r.emitterId ?? r.emissionId.split('#')[0]) === tx.emitterId);
  if (antenna && heard && heard.rssiDbm > -199 && heard.noiseDensityDbmHz !== undefined) {
    cn0 = heard.rssiDbm - heard.noiseDensityDbmHz;
  }
  const squelchDb = settings.squelch <= 0 ? 0 : Math.max(MIN_CLOSED_SQUELCH_DB, squelchThresholdDbm(settings.squelch) - (n0 + powerRatioToDbSafe(filterHz)));

  return {
    params: {
      tuningOffsetHz: tunedHz - tx.carrierHz,
      filterWidthHz: filterHz,
      cn0DbHz: cn0 ?? -Infinity,
      squelchDb,
      volume: Math.min(1, Math.max(0, settings.volume / 10)),
      signalPresent: antenna && cn0 !== null,
      paused,
    },
    cn0DbHz: antenna ? cn0 : lastCn0DbHz,
  };
}

const recordingCache_ = new Map<string, Promise<SpeechSource>>();

/** Same-origin copy of a CDN asset URL (the dev server and builds that ship public/ serve it), or null */
function sameOriginFallback(url: string): string | null {
  if (typeof location === 'undefined') {
    return null;
  }
  try {
    const u = new URL(url, location.href);

    return u.origin === location.origin ? null : u.pathname;
  } catch {
    return null;
  }
}

/**
 * Fetch the recording bytes. The sample decoder needs the bytes (fetch), which a CDN only allows with CORS,
 * whereas campaign voice plays through <audio> and needs none; when the CDN copy fails, try the same path on
 * this origin.
 */
export async function fetchRecording(url: string): Promise<ArrayBuffer> {
  let firstError: unknown;
  for (const candidate of [url, sameOriginFallback(url)]) {
    if (!candidate) {
      continue;
    }
    try {
      const res = await fetch(candidate);
      if (res.ok) {
        return await res.arrayBuffer();
      }
      firstError ??= new Error(`Recording ${candidate}: HTTP ${res.status}`);
    } catch (err) {
      firstError ??= err;
    }
  }
  throw firstError ?? new Error(`Recording ${url}: not found`);
}

function defaultLoadRecording(url: string, ctx: AudioContext | null): Promise<SpeechSource> {
  let loading = recordingCache_.get(url);
  if (!loading) {
    loading = (async () => {
      const bytes = await fetchRecording(url);
      const decoder = ctx ?? new OfflineAudioContext(1, 1, FM_IQ_SAMPLE_RATE);
      const buffer = await decoder.decodeAudioData(bytes);

      return { samples: buffer.getChannelData(0).slice(), sampleRate: buffer.sampleRate };
    })();
    recordingCache_.set(url, loading);
    loading.catch(() => recordingCache_.delete(url));
  }

  return loading;
}

function defaultSubscribeStation(listener: () => void): () => void {
  const bus = EventBus.getInstance();
  bus.on(Events.HAM_STATION_UPDATED, listener);

  return () => bus.off(Events.HAM_STATION_UPDATED, listener);
}

function defaultOnPageHide(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => undefined;
  }
  window.addEventListener('pagehide', listener);

  return () => window.removeEventListener('pagehide', listener);
}

/**
 * Plays one station receiver. Construct with the station (HamStationManager), the receiver device
 * id and the transmission; call start() from a user gesture; call update() right after any
 * control change the UI makes (station updates also trigger it); dispose() when leaving.
 */
export class StationReceiverAudio {
  private audio_: ReceiverAudioHandle | null = null;
  private ctx_: AudioContext | null = null;
  private starting_: Promise<void> | null = null;
  private generation_ = 0;
  private lastCn0_: number | null = null;
  /** Schedule phase at the last repeatPassage(): the audio runs this far behind the on-air schedule */
  private phaseShiftS_ = 0;
  private params_: FmReceiverParams;
  private readonly captions_: CaptionTrack;
  private readonly unsubscribers_: Array<() => void> = [];
  private readonly captionListeners_ = new Set<(cue: CaptionCue | null) => void>();
  private readonly deps_: Required<StationReceiverAudioDeps>;

  constructor(
    readonly station: StationReceiverSource,
    public deviceId: string,
    readonly transmission: StationTransmission,
    deps: StationReceiverAudioDeps = {}
  ) {
    this.captions_ = new CaptionTrack(transmission.recording.captions);
    this.deps_ = {
      createContext: deps.createContext ?? createReceiverContext,
      loadRecording: deps.loadRecording ?? defaultLoadRecording,
      startAudio: deps.startAudio ?? ((source, params, options) => FmReceiverAudio.start(source, params, options)),
      subscribeStation: deps.subscribeStation ?? defaultSubscribeStation,
      clock: deps.clock ?? SimClock,
      onPageHide: deps.onPageHide ?? defaultOnPageHide,
    };
    this.params_ = this.derive_();
  }
  /** Follow another receiver on the same station: the next tick derives its parameters from that one */
  setDevice(deviceId: string): void {
    if (deviceId !== this.deviceId) this.lastCn0_ = null;
    this.deviceId = deviceId;
  }

  /** The parameters last pushed (or that would be pushed) to the audio */
  get params(): Readonly<FmReceiverParams> {
    return this.params_;
  }

  get isPlaying(): boolean {
    return this.audio_ !== null && !this.audio_.isDisposed;
  }

  /**
   * Start the audio. Call from a user-gesture handler (the audio context is created and resumed
   * before the first await). Calling again while starting or playing returns the same work.
   */
  start(): Promise<void> {
    if (this.starting_) {
      return this.starting_;
    }
    if (this.isPlaying) {
      return Promise.resolve();
    }
    // The audio can dispose itself (processor error) without telling us: release the old context and
    // subscriptions before starting again
    this.dispose();
    const generation = ++this.generation_;
    const ctx = this.deps_.createContext();
    this.ctx_ = ctx;
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
    this.subscribe_();
    this.starting_ = this.start_(generation, ctx).finally(() => {
      if (this.generation_ === generation) {
        this.starting_ = null;
      }
    });

    return this.starting_;
  }

  /** Recompute the parameters from the station now and push them. */
  update(): void {
    this.params_ = this.derive_();
    this.audio_?.setParams(this.params_);
  }

  /** Caption at a position in the recording, seconds */
  captionAt(positionS: number): CaptionCue | null {
    return this.captions_.cueAt(positionS);
  }

  /** Caption being spoken now, or null in pauses and before the audio starts */
  currentCaption(): CaptionCue | null {
    return this.audio_?.currentCaption() ?? null;
  }

  /** Caption changes (null in pauses). May be called before start(); survives dispose and restart. */
  onCaption(listener: (cue: CaptionCue | null) => void): () => void {
    this.captionListeners_.add(listener);
    const off = this.audio_?.onCaption(listener);

    return () => {
      this.captionListeners_.delete(listener);
      off?.();
    };
  }

  /**
   * Restart the recording from its first word. The on-air carrier holds through the loop pause, so the
   * schedule only fixes where the recording sits in its loop: later resyncs keep this new phase.
   */
  repeatPassage(): void {
    if (!this.audio_) {
      return;
    }
    const phase = this.schedulePhaseS_(0);
    if (phase !== null) {
      this.phaseShiftS_ = phase;
    }
    this.audio_.repeatPassage();
  }

  /**
   * Seconds into the recording loop (passage then pause) the listener is at: the audio position
   * while it plays, otherwise the on-air schedule phase. Null before the first repetition.
   */
  positionS(): number | null {
    const reported = this.isPlaying ? this.audio_?.status?.positionS : undefined;
    if (reported !== undefined) {
      return reported;
    }

    return this.schedulePhaseS_(this.phaseShiftS_);
  }

  /** True in the pause after the last spoken phrase, when the station sends its carrier only */
  betweenRepeats(): boolean {
    const pos = this.positionS();
    const cues = this.transmission.recording.captions;
    const lastEnd = cues.length > 0 ? cues[cues.length - 1].endS : 0;

    return pos !== null && pos > lastEnd;
  }

  dispose(): void {
    this.generation_++;
    this.starting_ = null;
    for (const off of this.unsubscribers_.splice(0)) {
      off();
    }
    this.audio_?.dispose();
    this.audio_ = null;
    if (this.ctx_ && this.ctx_.state !== 'closed') {
      this.ctx_.close().catch(() => undefined);
    }
    this.ctx_ = null;
  }

  private async start_(generation: number, ctx: AudioContext | null): Promise<void> {
    try {
      const source = await this.deps_.loadRecording(this.transmission.recording.url, ctx);
      if (generation !== this.generation_) {
        return;
      }
      const passageS = source.samples.length / source.sampleRate;
      const periodS = this.transmission.schedule?.periodS;
      const loopPauseS = periodS && periodS > passageS ? periodS - passageS : undefined;
      this.params_ = this.derive_();
      const audio = await this.deps_.startAudio(source, this.params_, {
        ...(ctx ? { context: ctx } : {}),
        captions: this.captions_,
        receiver: loopPauseS === undefined ? {} : { loopPauseS },
      });
      if (generation !== this.generation_) {
        audio.dispose();
        return;
      }
      this.audio_ = audio;
      for (const listener of this.captionListeners_) {
        audio.onCaption(listener);
      }
      this.resync_();
      this.update();
    } catch (err) {
      if (generation === this.generation_) {
        this.dispose();
      }
      throw err;
    }
  }

  private subscribe_(): void {
    this.unsubscribers_.push(
      this.deps_.subscribeStation(() => this.update()),
      this.deps_.clock.onChange((change) => this.onClockChange_(change)),
      this.deps_.onPageHide(() => this.dispose())
    );
  }

  private onClockChange_(change: SimClockChange): void {
    if (change === 'jump' || (change === 'pause' && !this.isPaused_())) {
      this.resync_();
    }
    this.update();
  }

  /** Phase in the on-air schedule minus shiftS, wrapped to one period (null before the first repetition) */
  private schedulePhaseS_(shiftS: number): number | null {
    const s = this.transmission.schedule;
    if (!s) {
      return null;
    }
    const u = this.station.nowS - (this.transmission.startS ?? 0) - s.offsetS;
    if (u < 0) {
      return null;
    }
    const v = u - shiftS;

    return v - Math.floor(v / s.periodS) * s.periodS;
  }

  /** Seek the recording to the phase of the on-air schedule (keeping any repeatPassage shift) */
  private resync_(): void {
    const phase = this.schedulePhaseS_(this.phaseShiftS_);
    if (!this.audio_ || phase === null) {
      return;
    }
    this.audio_.seek(phase);
  }

  private isPaused_(): boolean {
    return PAUSE_REASONS.some((r) => this.deps_.clock.isPaused(r));
  }

  private derive_(): FmReceiverParams {
    const d = deriveStationReceiverParams(this.station, this.deviceId, this.transmission, this.lastCn0_, this.isPaused_());
    this.lastCn0_ = d.cn0DbHz;

    return d.params;
  }
}
